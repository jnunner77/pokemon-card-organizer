import type { IncomingMessage, ServerResponse } from 'node:http';
import { exemptFromRateLimits, requireRole } from '#application/access.ts';
import type { IdentifyCaller } from '#application/accounts/identify-caller.ts';
import type { Identity } from '#application/accounts/identity.ts';
import type { IdentifyGuest } from '#application/guests/identify-guest.ts';
import type { SignedInGuest } from '#application/guests/state.ts';
import type { ServerLog } from '#application/logging.ts';
import type { TrafficMonitor } from '#application/traffic/ports.ts';
import { credentialsOf } from '../../accounts/credentials.ts';
import { GUEST_COOKIE, type GuestResolver } from '../../guests/routes.ts';
import type { CallerResolver, IdentityResolver } from '../caller.ts';
import type { ClientResolver } from '../client.ts';
import { readCookie } from '../cookies.ts';
import { accessFailure } from '../errors.ts';
import { type Failure, sendFailure, sendJson } from '../respond.ts';
import type { Routes } from '../router.ts';
import type { StreamGate } from '../streams.ts';
import { clientAddress, type TrustProxy } from './client-address.ts';
import { closedAnswers, closedCount } from './closed.ts';
import { gate } from './gate.ts';
import { logRequest } from './request-log.ts';
import { setSecurityHeaders } from './security-headers.ts';
import { type Asker, MUTATING, type Security } from './security.ts';
import { staticFiles } from './static-files.ts';

/** What the routes learn about a request: who is calling, which guest, where from, and its live-update limit. */
export interface RequestContext {
  readonly identify: CallerResolver;
  readonly identity: IdentityResolver;
  readonly guest: GuestResolver;
  readonly client: ClientResolver;
  readonly streams: StreamGate;
}

export interface PipelineRoutes {
  /** Routes under /api, relative to it. */
  readonly api: Routes;
  /** The rest (/blob). */
  readonly root: Routes;
}

export interface PipelineOptions {
  readonly routes: (context: RequestContext) => PipelineRoutes;
  readonly identifyCaller: Pick<IdentifyCaller, 'execute'>;
  /** Null when this server has no guest viewing. */
  readonly identifyGuest: Pick<IdentifyGuest, 'execute'> | null;
  /** Rate limits and blocks; off when not given. */
  readonly security?: Security | undefined;
  /** The server's monthly traffic limit; never reached when not given. */
  readonly traffic?: TrafficMonitor | undefined;
  /** Set behind a reverse proxy, so the app sees clients' addresses and the HTTPS scheme. */
  readonly trustProxy?: TrustProxy;
  /** The pages, styles and scripts. */
  readonly publicDir: string;
  readonly log: ServerLog;
  /** How to answer errors adapters throw that mean something (such as a full disk). */
  readonly describeError?: (error: unknown) => Failure | null;
}

/** What the pipeline worked out about a request. */
interface Known {
  readonly ip: string;
  readonly secure: boolean;
  identity: Identity | null;
  guest: SignedInGuest | null;
  /** Turned away because the traffic limit is reached: not logged. */
  turnedAway: boolean;
}

/** A guest's twice-a-minute check and live updates don't count as using the page, so idle guests still time out. */
const QUIET_GUEST_PATHS = new Set(['/api/guest/me', '/api/guest/events']);
const HEALTH = /^\/health\/?$/i;
const SIGN_IN_ROUTE = /^\/auth\/(login|password|setup)(\/|$)/i;
const ADMIN_ROUTE = /^\/admin(\/|$)/i;
/**
 * What still goes through the usual steps past the traffic limit: signing in and out, changing your
 * own password (an administrator with a temporary one has to, to get in), and the health check
 * updates wait for.
 */
const SIGN_IN_REQUEST = /^\/api\/auth\/(login|password|logout)\/?$/i;
const HEALTH_REQUEST = /^\/api\/health\/?$/i;

const pathOf = (url: string): string => url.split(/[?#]/)[0] || '/';

/** The path and query of a request target, also when sent in absolute form (`GET http://host/x`). */
function requestTarget(raw: string | undefined): string {
  if (!raw) return '/';
  if (raw.startsWith('/')) return raw;
  try {
    const url = new URL(raw);
    return `${url.pathname}${url.search}`;
  } catch {
    return raw;
  }
}

/** Changes must come from this site's own pages, never from another site. */
function crossSite(req: IncomingMessage): boolean {
  if (!MUTATING.has(req.method ?? '')) return false;
  if (req.headers['sec-fetch-site'] === 'cross-site') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  let host = '';
  try {
    host = new URL(origin).host;
  } catch {
    // "null" or garbage: treated as cross-site below.
  }
  return host !== req.headers.host;
}

const CROSS_SITE: Failure = { status: 403, code: 'not_granted', message: 'Cross-site requests are not allowed' };
const BAD_TOKEN: Failure = { status: 401, code: 'token', message: 'Invalid or expired API token' };
const NOT_FOUND: Failure = { status: 404, code: 'not_found', message: 'Not found' };

function sendPlain(res: ServerResponse, status: number, text: string): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(text));
  res.end(text);
}

/**
 * Every request, in order: its log entry and security headers; the guest and the caller; the
 * firewall (blocks and the per-address or per-guest limit); past the monthly traffic limit, the
 * closed page or a refusal for all but signed-in administrators; a bad API token; the sign-in gate and
 * page redirects; then for the API no-store, the health check, the cross-site check, the per-person
 * and sign-in limits, the heavy limit and the routes; then /blob, the pages and a 404.
 */
export function requestPipeline(options: PipelineOptions): (req: IncomingMessage, res: ServerResponse) => void {
  const { security, log, identifyCaller, identifyGuest } = options;
  const known = new WeakMap<IncomingMessage, Known>();
  const askerOf = ({ ip, identity, guest }: Known): Asker => ({ ip, userId: identity?.id, guestId: guest?.id, unlimited: exemptFromRateLimits(identity) });

  const { api, root } = options.routes({
    identify: (req) => known.get(req)?.identity ?? null,
    identity: (req) => known.get(req)?.identity ?? null,
    guest: (req) => known.get(req)?.guest ?? null,
    client: (req) => known.get(req) ?? { ip: req.socket.remoteAddress ?? '', secure: false },
    streams: (req, _res, key) => {
      const state = known.get(req);
      return security && state ? security.openStream(askerOf(state), key) : { release: () => {} };
    },
  });
  const files = staticFiles(options.publicDir);
  const { traffic } = options;
  const answerClosed = closedAnswers(options.publicDir);
  /** Answers still open to anyone but a signed-in administrator: live updates and downloads end when the limit is reached. */
  const open = new Set<ServerResponse>();
  traffic?.onClosed(() => {
    log.info('app', "The server's monthly traffic limit is reached: only administrators are let in");
    for (const res of open) res.destroy();
  });

  /** Past the traffic limit: answer anyone but a signed-in administrator, and say whether that was done. */
  function turnAway(req: IncomingMessage, res: ServerResponse, state: Known, path: string): boolean {
    if (!traffic || exemptFromRateLimits(state.identity)) return false;
    const method = req.method ?? 'GET';
    const health = (method === 'GET' || method === 'HEAD') && HEALTH_REQUEST.test(path);
    const passes = health || (method === 'POST' && SIGN_IN_REQUEST.test(path));
    if (traffic.closed() && !passes) {
      state.turnedAway = true;
      // For the page's live updates (public/runtime.js): this refusal isn't over in seconds.
      res.setHeader('X-Traffic-Limit', 'reached');
      const limited = security?.closedLimit(state.ip, closedCount(method, path));
      if (limited) sendFailure(res, limited);
      else answerClosed(res, method, path);
      return true;
    }
    // A caller who has already left would never send 'close' again.
    if (!health && !res.destroyed) {
      open.add(res);
      res.on('close', () => open.delete(res));
    }
    return false;
  }

  /** Hand the request to the route that owns it; false if none does. `url` is what the routes see. */
  async function serve(routes: Routes, req: IncomingMessage, res: ServerResponse, state: Known, url: string): Promise<boolean> {
    const method = req.method ?? 'GET';
    const path = pathOf(url);
    if (!routes.owns(method, path)) return false;
    // The heavy limit counts only callers the route will serve: anyone else is refused (401/403) first.
    const heavy = routes.heavyLimit(method, path);
    if (security && heavy && requireRole(state.identity, heavy.role).ok) {
      const refusal = security.heavy(askerOf(state));
      if (refusal) {
        sendFailure(res, refusal);
        return true;
      }
    }
    req.url = url;
    return routes.handle(req, res);
  }

  async function serveApi(req: IncomingMessage, res: ServerResponse, state: Known, url: string): Promise<void> {
    const method = req.method ?? 'GET';
    // What follows "/api", which the routes see.
    const after = url.slice(4);
    const rest = after.startsWith('/') ? after : `/${after}`;
    const path = pathOf(rest);
    res.setHeader('Cache-Control', 'no-store');
    if ((method === 'GET' || method === 'HEAD') && HEALTH.test(path)) return sendJson(res, 200, { status: 'ok' });
    if (crossSite(req)) return sendFailure(res, CROSS_SITE);
    if (security) {
      const limited = security.apiLimit(askerOf(state), method, path) ?? (method === 'POST' && SIGN_IN_ROUTE.test(path) ? security.signInAttempt(state.ip) : null);
      if (limited) return sendFailure(res, limited);
    }
    if (await serve(api, req, res, state, rest)) return;
    if (ADMIN_ROUTE.test(path)) {
      const allowed = requireRole(state.identity, 'admin');
      if (!allowed.ok) return sendFailure(res, accessFailure(allowed.error));
    }
    sendFailure(res, NOT_FOUND);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const url = requestTarget(req.url);
    req.url = url;
    const path = pathOf(url);
    const state: Known = { ...clientAddress(req, options.trustProxy), identity: null, guest: null, turnedAway: false };
    known.set(req, state);
    logRequest(log, req, res, { path, ip: state.ip, user: () => state.identity?.name, turnedAway: () => state.turnedAway });
    setSecurityHeaders(res, state.secure);

    // A guest from the QR code, if any, before the firewall so they get a guest's limits.
    const token = readCookie(req, GUEST_COOKIE);
    if (identifyGuest && token) state.guest = await identifyGuest.execute({ token, touch: !(method === 'GET' && QUIET_GUEST_PATHS.has(path)) });
    // Who is calling, before the firewall so signed-in administrators aren't rate limited or blocked.
    const { identity, badToken } = await identifyCaller.execute(credentialsOf(req));
    state.identity = identity;

    if (security) {
      const asker = askerOf(state);
      const refused = security.admit(asker, path);
      if (refused) {
        if (refused.close) res.setHeader('Connection', 'close');
        return sendFailure(res, refused);
      }
      res.on('finish', () => security.noteOutcome(asker, path, res.statusCode));
    }
    if (turnAway(req, res, state, path)) return;
    // A bad API token is refused after the firewall, so it still counts against its address.
    if (badToken) return sendFailure(res, BAD_TOKEN);

    const decision = gate(method, path, identity);
    if (decision.kind === 'refused') return sendFailure(res, decision.failure);
    if (decision.kind === 'redirect') {
      res.setHeader('Location', decision.to);
      return sendPlain(res, 302, `Found. Redirecting to ${decision.to}`);
    }

    const lower = path.toLowerCase();
    if (lower === '/api' || lower.startsWith('/api/')) return serveApi(req, res, state, url);
    if (await serve(root, req, res, state, url)) return;
    if (await files(req, res, path)) return;
    sendPlain(res, 404, `Cannot ${method} ${path}`);
  }

  function fail(req: IncomingMessage, res: ServerResponse, error: unknown): void {
    const path = pathOf(requestTarget(req.url));
    const failure = options.describeError?.(error) ?? null;
    if (failure) {
      // The disk is full or can't be written: nothing was changed, and it shows in the problems banner.
      if (failure.status === 503) log.error('app', `${req.method} ${path}: ${failure.message}`);
    } else {
      const e = error instanceof Error ? error : undefined;
      log.error('app', `${req.method} ${path} failed: ${e?.message ?? String(error)}`, { stack: e?.stack?.split('\n').slice(0, 6).join(' | ') });
    }
    if (res.headersSent) {
      res.end();
      return;
    }
    sendFailure(res, failure ?? { status: 500, code: 'internal', message: 'Something went wrong on the server' });
  }

  return (req, res) => {
    // Routes see their own part of the address, so the whole one is kept for the error log.
    const asked = req.url;
    handle(req, res)
      .catch((error: unknown) => {
        req.url = asked;
        fail(req, res, error);
      })
      // Nothing may be left to reject: main.ts treats that as a crash.
      .catch(() => res.destroy());
  };
}
