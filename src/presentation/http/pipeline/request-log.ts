import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ServerLog } from '#application/logging.ts';

export interface RequestFacts {
  /** The path without its query string, which can hold a guest key. */
  readonly path: string;
  readonly ip: string;
  /** Who made it, if they're signed in; known by the time the answer is sent. */
  readonly user: () => string | undefined;
  /** Refused because the monthly traffic limit is reached: not logged, as a flood or a retrying tab would fill the log. */
  readonly turnedAway?: () => boolean;
}

/** Log API requests, failures and slow requests (pictures and page files only when they fail). */
export function logRequest(log: ServerLog, req: IncomingMessage, res: ServerResponse, { path, ip, user, turnedAway }: RequestFacts): void {
  const method = req.method;
  const start = process.hrtime.bigint();
  const id = crypto.randomBytes(6).toString('hex');
  res.setHeader('X-Request-Id', id);
  res.on('finish', () => {
    if (turnedAway?.()) return;
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const isApi = path.startsWith('/api/') && path !== '/api/health' && path !== '/api/events';
    if (!isApi && res.statusCode < 400 && ms < 3000) return;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 && res.statusCode !== 401 && res.statusCode !== 404 ? 'warn' : 'info';
    const by = user();
    log.log(level, 'http', `${method} ${path} ${res.statusCode} ${Math.round(ms)} ms`, { id, ip, ...(by ? { user: by } : {}) });
  });
}
