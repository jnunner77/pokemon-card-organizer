import type { ServerLog } from '#application/logging.ts';
import type { Failure } from '../respond.ts';

// Protection for running on the open internet (adapted from Boards): rate limits per client
// address and per signed-in person, temporary blocks for abusive clients that grow
// exponentially for repeat offenders, a cap on open live-update connections, and a list of
// trusted addresses that are never limited. Administrators signed in with a session are never
// limited or blocked either (Asker.unlimited). Everything is in memory and resets on restart.
// It takes plain facts about a request and answers with the refusal to send, or null.

/** Token bucket: `burst` requests at once, refilling to allow `perMinute` on average. */
export interface Limit {
  burst: number;
  perMinute: number;
}

export interface SecurityOptions {
  /** Every request (pages, pictures, API) per client address. */
  ip: Limit;
  /** API requests from someone not signed in, per address. */
  anonymous: Limit;
  /** API requests per signed-in person other than administrators (or API token). */
  user: Limit;
  /** Changes (POST/PUT/PATCH/DELETE) per signed-in person other than administrators. */
  mutations: Limit;
  /** Sign-in attempts per address. */
  signIn: Limit;
  /** Expensive operations (backups, restores, price runs, price-site searches) per person other than administrators. */
  heavy: Limit;
  /** Every request (cards, pictures, pages) per signed-in guest, instead of the per-address limit. */
  guest: Limit;
  /**
   * Guest sign-in and the guest page's start-up check, per address. Looser than signIn: at a card
   * show many guests share the venue's Wi-Fi or a phone network's address.
   */
  guestSignIn: Limit;
  /** The sign-in page and refusals past the monthly traffic limit, per address. Never counts towards a block. */
  closed: Limit;
  streamsPerUser: number;
  streamsPerIp: number;
  streamsTotal: number;
  /**
   * Temporary blocks: an address that trips limits this often, fails sign-in this often, or
   * asks for this many missing API paths within the window is blocked. Each further block of
   * the same address within a day lasts twice as long, up to maxDurationMs.
   */
  ban: { violations: number; authFailures: number; notFound: number; windowMs: number; durationMs: number; maxDurationMs: number };
  maxTrackedKeys: number;
  /** Trusted client addresses (exact IPs or IPv4 CIDR ranges) that are never limited or blocked. */
  allowlist: string[];
}

export const DEFAULT_SECURITY: SecurityOptions = {
  ip: { burst: 400, perMinute: 900 },
  anonymous: { burst: 30, perMinute: 60 },
  user: { burst: 200, perMinute: 600 },
  mutations: { burst: 100, perMinute: 240 },
  signIn: { burst: 5, perMinute: 5 },
  heavy: { burst: 10, perMinute: 6 },
  guest: { burst: 300, perMinute: 600 },
  guestSignIn: { burst: 40, perMinute: 60 },
  closed: { burst: 20, perMinute: 20 },
  streamsPerUser: 10,
  streamsPerIp: 20,
  streamsTotal: 200,
  ban: { violations: 60, authFailures: 20, notFound: 120, windowMs: 10 * 60_000, durationMs: 15 * 60_000, maxDurationMs: 24 * 60 * 60_000 },
  maxTrackedKeys: 50_000,
  allowlist: [],
};

function ipv4ToInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  const [a = 0, b = 0, c = 0, d = 0] = parts;
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

/** Exact addresses and IPv4 CIDR ranges ("203.0.113.0/24"). */
export function ipMatcher(entries: string[]): (ip: string) => boolean {
  const exact = new Set<string>();
  const ranges: { base: number; mask: number }[] = [];
  for (const raw of entries.map((e) => e.trim()).filter(Boolean)) {
    const [addr = '', bits] = raw.split('/');
    const base = ipv4ToInt(addr);
    if (bits !== undefined && base !== null && /^\d+$/.test(bits) && Number(bits) <= 32) {
      const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
      ranges.push({ base: (base & mask) >>> 0, mask });
    } else exact.add(raw.toLowerCase());
  }
  return (ip: string) => {
    const plain = ip.toLowerCase().replace(/^::ffff:/, '');
    if (exact.has(ip.toLowerCase()) || exact.has(plain)) return true;
    const n = ipv4ToInt(plain);
    return n !== null && ranges.some((r) => ((n & r.mask) >>> 0) === r.base);
  };
}

export class TokenBucket {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  private readonly limit: Limit;
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(limit: Limit, maxKeys: number, now: () => number) {
    this.limit = limit;
    this.maxKeys = maxKeys;
    this.now = now;
  }

  /** Spend one token; when empty, how long until one is back. */
  take(key: string): { ok: true } | { ok: false; retryAfterMs: number } {
    const now = this.now();
    const rate = this.limit.perMinute / 60_000;
    let b = this.buckets.get(key);
    if (b) {
      b.tokens = Math.min(this.limit.burst, b.tokens + (now - b.at) * rate);
      b.at = now;
      this.buckets.delete(key);
    } else {
      b = { tokens: this.limit.burst, at: now };
      if (this.buckets.size >= this.maxKeys) this.evict();
    }
    this.buckets.set(key, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { ok: true };
    }
    return { ok: false, retryAfterMs: Math.ceil((1 - b.tokens) / rate) };
  }

  sweep() {
    const now = this.now();
    const rate = this.limit.perMinute / 60_000;
    for (const [key, b] of this.buckets) if (b.tokens + (now - b.at) * rate >= this.limit.burst) this.buckets.delete(key);
  }

  private evict() {
    this.sweep();
    let excess = this.buckets.size - Math.floor(this.maxKeys * 0.9);
    for (const key of this.buckets.keys()) {
      if (excess-- <= 0) break;
      this.buckets.delete(key);
    }
  }
}

class EventCounter {
  private readonly events = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly now: () => number;
  constructor(windowMs: number, maxKeys: number, now: () => number) {
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.now = now;
  }
  add(key: string): number {
    const now = this.now();
    const list = (this.events.get(key) ?? []).filter((t) => now - t < this.windowMs);
    list.push(now);
    this.events.delete(key);
    if (this.events.size >= this.maxKeys) {
      const [oldest] = this.events.keys();
      if (oldest !== undefined) this.events.delete(oldest);
    }
    this.events.set(key, list);
    return list.length;
  }
  clear(key: string) {
    this.events.delete(key);
  }
  sweep() {
    const now = this.now();
    for (const [key, list] of this.events) if (!list.some((t) => now - t < this.windowMs)) this.events.delete(key);
  }
}

/** What the limits need to know about a request. */
export interface Asker {
  readonly ip: string;
  /** The signed-in person (or an API token acting as one). */
  readonly userId?: string | undefined;
  /** A guest from the QR code. */
  readonly guestId?: string | undefined;
  /** A signed-in administrator, never limited or blocked. */
  readonly unlimited: boolean;
}

/** The answer to a refused request; `close` also drops the connection. */
export type Refusal = Failure & { readonly close?: true };

export const MUTATING: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** Where a 401 means a wrong password. */
const SIGN_IN_PATHS = new Set(['/api/auth/login', '/api/auth/password', '/api/auth/setup']);
const DAY_MS = 86_400_000;

export interface BanInfo {
  ip: string;
  until: string;
  reason: string;
  /** How many times this address has been blocked in the last day. */
  strikes: number;
}

const BLOCKED: Refusal = { status: 403, code: 'blocked', message: 'Access from your network is temporarily blocked.', close: true };
const TOO_MANY_STREAMS: Refusal = { status: 429, code: 'rate_limited', message: 'Too many open live-update connections. Close some tabs and reload.', retryAfter: 30 };

export class Security {
  readonly options: SecurityOptions;
  private readonly buckets: Record<'ip' | 'anonymous' | 'user' | 'mutations' | 'signIn' | 'heavy' | 'guest' | 'guestSignIn' | 'closed', TokenBucket>;
  private readonly violations: EventCounter;
  private readonly authFailures: EventCounter;
  private readonly notFounds: EventCounter;
  private readonly bans = new Map<string, { until: number; reason: string }>();
  /** Recent blocks per address, so repeat offenders are blocked for longer. */
  private readonly strikes = new Map<string, number[]>();
  private readonly streams = new Map<string, number>();
  private streamsOpen = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly trusted: (ip: string) => boolean;
  /** Totals since the server started, for the Security page. */
  readonly stats = { limited: 0, blocked: 0, refused: 0 };

  private readonly log: ServerLog | undefined;
  private readonly now: () => number;

  constructor(options: Partial<SecurityOptions> = {}, log?: ServerLog, now: () => number = Date.now) {
    this.log = log;
    this.now = now;
    this.options = { ...DEFAULT_SECURITY, ...options, ban: { ...DEFAULT_SECURITY.ban, ...options.ban } };
    const o = this.options;
    const b = (l: Limit) => new TokenBucket(l, o.maxTrackedKeys, now);
    this.buckets = { ip: b(o.ip), anonymous: b(o.anonymous), user: b(o.user), mutations: b(o.mutations), signIn: b(o.signIn), heavy: b(o.heavy), guest: b(o.guest), guestSignIn: b(o.guestSignIn), closed: b(o.closed) };
    this.violations = new EventCounter(o.ban.windowMs, o.maxTrackedKeys, now);
    this.authFailures = new EventCounter(o.ban.windowMs, o.maxTrackedKeys, now);
    this.notFounds = new EventCounter(o.ban.windowMs, o.maxTrackedKeys, now);
    this.trusted = ipMatcher(o.allowlist);
  }

  start(everyMs = 60_000) {
    this.timer = setInterval(() => {
      try {
        this.sweep();
      } catch (err) {
        this.log?.error('security', `Clearing old blocks and counts failed: ${err instanceof Error ? (err.stack ?? err.message) : err}`);
      }
    }, everyMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  sweep() {
    for (const b of Object.values(this.buckets)) b.sweep();
    for (const c of [this.violations, this.authFailures, this.notFounds]) c.sweep();
    const now = this.now();
    for (const [ip, ban] of this.bans) if (ban.until <= now) this.bans.delete(ip);
    for (const [ip, list] of this.strikes) {
      const recent = list.filter((t) => now - t < DAY_MS);
      if (recent.length) this.strikes.set(ip, recent);
      else this.strikes.delete(ip);
    }
  }

  isTrusted(ip: string) {
    return this.trusted(ip);
  }

  isBanned(ip: string) {
    const ban = this.bans.get(ip);
    if (!ban) return false;
    if (ban.until <= this.now()) {
      this.bans.delete(ip);
      return false;
    }
    return true;
  }

  /** Block an address. Each block within a day doubles the length: 15 min, 30 min, 1 h … up to a day. */
  ban(ip: string, reason: string) {
    if (this.isBanned(ip) || this.trusted(ip)) return;
    const now = this.now();
    const strikes = [...(this.strikes.get(ip) ?? []).filter((t) => now - t < DAY_MS), now];
    this.strikes.set(ip, strikes);
    const ms = Math.min(this.options.ban.maxDurationMs, this.options.ban.durationMs * 2 ** (strikes.length - 1));
    this.bans.set(ip, { until: now + ms, reason });
    this.stats.blocked++;
    this.log?.warn('security', `Blocked ${ip} for ${Math.round(ms / 60_000)} minutes: ${reason}`, { ip, reason, minutes: Math.round(ms / 60_000), strikes: strikes.length });
  }

  unban(ip: string) {
    const had = this.bans.delete(ip);
    this.strikes.delete(ip);
    if (had) this.log?.info('security', `Unblocked ${ip}`, { ip });
    return had;
  }

  listBans(): BanInfo[] {
    this.sweep();
    return [...this.bans].map(([ip, b]) => ({ ip, until: new Date(b.until).toISOString(), reason: b.reason, strikes: this.strikes.get(ip)?.length ?? 1 }));
  }

  private count(counter: EventCounter, ip: string, threshold: number, reason: string) {
    if (this.trusted(ip)) return;
    if (counter.add(ip) >= threshold) {
      counter.clear(ip);
      this.ban(ip, reason);
    }
  }

  /** Spend from a bucket; over the limit is a 429 (and repeated 429s get the address blocked). */
  check(bucket: keyof Security['buckets'], key: string, ip: string, what = 'requests'): Refusal | null {
    if (this.trusted(ip)) return null;
    const r = this.buckets[bucket].take(key);
    if (r.ok) return null;
    this.stats.limited++;
    this.count(this.violations, ip, this.options.ban.violations, 'repeatedly went over the rate limits');
    const secs = Math.max(1, Math.ceil(r.retryAfterMs / 1000));
    return { status: 429, code: 'rate_limited', message: `Too many ${what}. Try again in ${secs} second${secs === 1 ? '' : 's'}.`, retryAfter: secs };
  }

  /**
   * One answer to someone turned away by the traffic limit. The sign-in page, its script and
   * everything else each have their own count (`what`), so a tab that keeps retrying can't use up
   * the page's. Taken from
   * the bucket directly rather than through check(), so it never adds up to a block: that would
   * also turn away an administrator at the same address, say behind an old tab that keeps trying.
   */
  closedLimit(ip: string, what: 'page' | 'script' | 'other'): Refusal | null {
    if (this.trusted(ip)) return null;
    const r = this.buckets.closed.take(`${what}:${ip}`);
    if (r.ok) return null;
    this.stats.limited++;
    const secs = Math.max(1, Math.ceil(r.retryAfterMs / 1000));
    return { status: 429, code: 'rate_limited', message: `Too many requests. Try again in ${secs} second${secs === 1 ? '' : 's'}.`, retryAfter: secs };
  }

  /** The firewall: refuse blocked addresses and apply the per-address (or per-guest) limit. */
  admit(asker: Asker, path: string): Refusal | null {
    const { ip, guestId, unlimited } = asker;
    if (!unlimited && this.isBanned(ip)) {
      this.stats.refused++;
      return BLOCKED;
    }
    if (path === '/api/health' || unlimited) return null;
    // A signed-in guest has their own limit, so guests sharing a venue's address don't use up each other's.
    return guestId ? this.check('guest', `guest:${guestId}`, ip) : this.check('ip', ip, ip);
  }

  /** Watch for abuse in how a request that got past the firewall was answered. */
  noteOutcome(asker: Asker, path: string, status: number): void {
    if (path === '/api/health') return;
    if (status === 401 && SIGN_IN_PATHS.has(path)) this.count(this.authFailures, asker.ip, this.options.ban.authFailures, 'too many failed sign-ins');
    else if (!asker.unlimited && status === 404 && path.startsWith('/api/')) this.count(this.notFounds, asker.ip, this.options.ban.notFound, 'probing for API paths');
  }

  /** Per-person (or anonymous) API limits, after sign-in has identified the caller. `apiPath` is relative to /api. */
  apiLimit(asker: Asker, method: string, apiPath: string): Refusal | null {
    const { ip, userId, guestId, unlimited } = asker;
    if (unlimited) return null;
    if (userId === undefined) {
      // Guests were limited by the firewall already; their sign-in has its own, looser, per-address limit.
      if (guestId) return null;
      return apiPath.startsWith('/guest/') ? this.check('guestSignIn', ip, ip, 'guest sign-ins from your network') : this.check('anonymous', ip, ip);
    }
    return this.check('user', userId, ip) ?? (MUTATING.has(method) ? this.check('mutations', userId, ip, 'changes') : null);
  }

  /** One sign-in attempt; administrators are limited too. */
  signInAttempt(ip: string): Refusal | null {
    return this.check('signIn', ip, ip, 'sign-in attempts');
  }

  /** One expensive operation. */
  heavy({ ip, userId, unlimited }: Asker): Refusal | null {
    if (unlimited) return null;
    return this.check('heavy', userId ?? `ip:${ip}`, ip, 'backup, restore and price operations');
  }

  /**
   * Reserve a live-update connection. A signed-in guest's (`guestId`) count against that guest
   * instead of their address, like their requests, so guests sharing a venue's Wi-Fi don't use up
   * each other's.
   */
  openStream(asker: Asker, guestId?: string): { readonly release: () => void } | { readonly refused: Refusal } {
    const { ip, unlimited } = asker;
    const who = guestId ? `guest:${guestId}` : (asker.userId ?? `ip:${ip}`);
    const o = this.options;
    const perIp = !guestId && (this.streams.get(`ip:${ip}`) ?? 0) >= o.streamsPerIp;
    if (!this.trusted(ip) && !unlimited && (this.streamsOpen >= o.streamsTotal || (this.streams.get(who) ?? 0) >= o.streamsPerUser || perIp)) {
      return { refused: TOO_MANY_STREAMS };
    }
    // An administrator's connections are not counted anywhere, so they never use up other people's allowance.
    if (unlimited) return { release: () => {} };
    const keys = who === `ip:${ip}` || guestId ? [who] : [who, `ip:${ip}`];
    for (const k of keys) this.streams.set(k, (this.streams.get(k) ?? 0) + 1);
    this.streamsOpen++;
    let done = false;
    return {
      release: () => {
        if (done) return;
        done = true;
        this.streamsOpen--;
        for (const k of keys) {
          const n = (this.streams.get(k) ?? 1) - 1;
          if (n > 0) this.streams.set(k, n);
          else this.streams.delete(k);
        }
      },
    };
  }

  summary() {
    return { stats: { ...this.stats }, streamsOpen: this.streamsOpen, bans: this.listBans(), limits: this.options, allowlist: this.options.allowlist };
  }
}
