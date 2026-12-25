import fs from 'node:fs';
import type { ServerLog } from '#application/logging.ts';
import type { SourceUnavailable } from '#application/catalog/ports.ts';
import { SourcePaused } from '#application/pricing/errors.ts';
import type { PcUsage } from '#application/pricing/ports.ts';
import { quietLogger } from '../logging/logger.ts';
import { retryAfterMs } from '../http/get.ts';

// PriceCharting allows one call a second and blocks (then revokes) an account that makes more, so
// every call and every retry, from the daily update or a person's search, waits its turn behind
// this guard: spacing, a cool-down after "too many requests", a breaker after repeated failures and
// a daily call budget kept across restarts.

/** What PriceCharting's API allows (https://www.pricecharting.com/api-documentation#api-limits). */
export const PC_RULES = {
  /** "The API is limited to 1 call every second. Any more than that and your calls will be blocked and your account permissions revoked." */
  minGapMs: 1000,
  /** Our spacing: a quarter of a second more, for clocks and networks that aren't exact. */
  gapMs: 1250,
  /** After a 429 (too many requests): no calls for at least this long, or as long as its Retry-After asks. */
  coolDownMs: 10 * 60_000,
  /** Calls that fail in a row (after their retries) before the breaker stops all calls for breakerMs. */
  breakerAfter: 5,
  breakerMs: 10 * 60_000,
  /** Answers kept and reused for this long, so the same product or search isn't asked twice in a row. */
  cacheMs: 10 * 60_000,
  /** Calls a day, so a runaway loop can't make thousands (a 122-card binder needs about 250). */
  dailyLimit: 2000,
  /** Tries per call (only busy or unreachable answers are tried again), and how long one call may take in all. */
  attempts: 3,
  deadlineMs: 90_000,
};

export interface GuardOptions {
  /** Least time between two calls, retries included (PriceCharting allows one a second). */
  readonly gapMs?: number | undefined;
  /** Calls allowed a day (PRICECHARTING_DAILY_LIMIT). */
  readonly dailyLimit?: number | undefined;
  /** Where the day's call count is kept, so a restart doesn't reset it. */
  readonly usageFile?: string | undefined;
  readonly log?: ServerLog | undefined;
  readonly now?: (() => number) | undefined;
  /** Cool-down after a 429 and breaker times (the tests shorten them). */
  readonly coolDownMs?: number | undefined;
  readonly breakerMs?: number | undefined;
  /** How a wait is waited (the tests move their clock instead). */
  readonly pause?: ((ms: number) => Promise<void>) | undefined;
}

export class PriceChartingGuard {
  readonly #gapMs: number;
  readonly #limit: number;
  readonly #log: ServerLog;
  readonly #now: () => number;
  readonly #coolDownMs: number;
  readonly #breakerMs: number;
  readonly #pause: (ms: number) => Promise<void>;
  readonly #usageFile: string | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  /** When the last request (any attempt) ended. */
  #last = 0;
  #usage: { day: string; calls: number; warned: boolean };
  #paused: { until: number; why: string } | null = null;
  #failures = 0;
  /** Calls made, for the tests and the logs. */
  calls = 0;

  constructor(o: GuardOptions = {}) {
    // Never closer together than PriceCharting allows, whatever is asked.
    this.#gapMs = Math.max(o.gapMs ?? PC_RULES.gapMs, o.gapMs === 0 ? 0 : PC_RULES.minGapMs);
    this.#limit = o.dailyLimit && o.dailyLimit > 0 ? o.dailyLimit : PC_RULES.dailyLimit;
    this.#log = o.log ?? quietLogger();
    this.#now = o.now ?? Date.now;
    this.#coolDownMs = o.coolDownMs ?? PC_RULES.coolDownMs;
    this.#breakerMs = o.breakerMs ?? PC_RULES.breakerMs;
    this.#pause = o.pause ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.#usageFile = o.usageFile;
    this.#usage = { day: this.day(), calls: 0, warned: false };
    if (o.usageFile) {
      try {
        const saved = JSON.parse(fs.readFileSync(o.usageFile, 'utf8')) as { day?: string; calls?: number; pausedUntil?: number; pausedWhy?: string };
        if (saved.day === this.#usage.day && Number.isFinite(saved.calls)) this.#usage.calls = Number(saved.calls);
        // A cool-down outlasts a restart: PriceCharting still counts it.
        if (Number(saved.pausedUntil) > this.#now()) this.#paused = { until: Number(saved.pausedUntil), why: String(saved.pausedWhy ?? 'PriceCharting asked us to slow down.') };
      } catch {
        // none yet, or unreadable: start counting from zero
      }
    }
  }

  now(): number {
    return this.#now();
  }

  /** Today (UTC), as the daily budget counts it. */
  day(): string {
    return new Date(this.#now()).toISOString().slice(0, 10);
  }

  wait(ms: number): Promise<void> {
    return this.#pause(ms);
  }

  /** Run `work` after everything asked before it has finished, one at a time. */
  inTurn<T>(work: () => Promise<T>): Promise<T> {
    const p = this.#queue.then(work, work);
    this.#queue = p.catch(() => {});
    return p;
  }

  /** Why PriceCharting isn't being asked right now, or null. */
  out(): string | null {
    if (this.#paused && this.#paused.until > this.#now()) return this.#paused.why;
    if (this.#usage.day === this.day() && this.#usage.calls >= this.#limit) return `PriceCharting's daily call budget (${this.#limit}) is spent; it's asked again tomorrow.`;
    return null;
  }

  usageNow(cached: number): PcUsage {
    const day = this.day();
    const paused = this.#paused && this.#paused.until > this.#now() ? this.#paused : null;
    const spent = this.#usage.day === day && this.#usage.calls >= this.#limit;
    return {
      day,
      calls: this.#usage.day === day ? this.#usage.calls : 0,
      limit: this.#limit,
      gapMs: this.#gapMs,
      pausedUntil: paused ? new Date(paused.until).toISOString() : spent ? `${day}T23:59:59.999Z` : null,
      pausedWhy: paused ? paused.why : spent ? this.out() : null,
      failuresInARow: this.#failures,
      lastCallAt: this.#last ? new Date(this.#last).toISOString() : null,
      cached,
    };
  }

  /** Wait for PriceCharting's turn: at least gapMs after the last request ended, and only when it isn't paused or out of budget. */
  async turn(): Promise<void> {
    const out = this.out();
    if (out) throw new SourcePaused(out);
    const day = this.day();
    if (this.#usage.day !== day) this.#usage = { day, calls: 0, warned: false };
    const wait = this.#last + this.#gapMs - this.#now();
    if (wait > 0) await this.#pause(wait);
    this.#usage.calls++;
    this.calls++;
    if (!this.#usage.warned && this.#usage.calls >= Math.ceil(this.#limit * 0.8)) {
      this.#usage.warned = true;
      this.#log.warn('pricing', `PriceCharting: ${this.#usage.calls} of today's ${this.#limit} calls made`, { calls: this.#usage.calls, limit: this.#limit });
    }
    if (this.#usage.calls === this.#limit) this.#log.error('pricing', `PriceCharting's daily call budget (${this.#limit}) is spent; it isn't asked again until tomorrow (UTC). Raise PRICECHARTING_DAILY_LIMIT if the binder really needs more.`, { limit: this.#limit });
    this.#save();
  }

  /** A request ended (answered or not): the next waits gapMs from now. */
  ended(): void {
    this.#last = this.#now();
  }

  /** PriceCharting answered: its failures in a row are over. */
  succeeded(): void {
    this.#failures = 0;
  }

  /** A call that failed after its tries: counted toward the breaker. */
  failed<E extends SourceUnavailable>(err: E): E {
    if (++this.#failures >= PC_RULES.breakerAfter) {
      this.#hold(this.#breakerMs, `PriceCharting failed ${this.#failures} times in a row (${err.message}).`);
      this.#failures = 0;
    }
    return err;
  }

  /** Too many requests (429): every call stops for a while, rather than risk the account. */
  tooMany(why: string, retryAfter: string | null): SourcePaused {
    const asked = retryAfterMs(retryAfter);
    const said = `PriceCharting said too many requests (429)${why ? `: ${why}` : ''}.`;
    this.#hold(Math.max(this.#coolDownMs, asked ?? 0), said);
    return new SourcePaused(this.#paused?.why ?? said);
  }

  #hold(ms: number, why: string): void {
    const until = this.#now() + ms;
    if (this.#paused && this.#paused.until >= until) return;
    this.#paused = { until, why };
    this.#log.error('pricing', `${why} PriceCharting isn't asked again until ${new Date(until).toISOString()}.`, { minutes: Math.round(ms / 60_000) });
    this.#save();
  }

  #save(): void {
    if (!this.#usageFile) return;
    try {
      const tmp = `${this.#usageFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ day: this.#usage.day, calls: this.#usage.calls, ...(this.#paused ? { pausedUntil: this.#paused.until, pausedWhy: this.#paused.why } : {}) }));
      fs.renameSync(tmp, this.#usageFile);
    } catch (err) {
      this.#log.warn('pricing', `Couldn't save PriceCharting's call count: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
