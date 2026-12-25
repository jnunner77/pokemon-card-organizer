import type { IncomingMessage, ServerResponse } from 'node:http';
import { type Caller, requireRole } from '#application/access.ts';
import type { SearchLogs } from '#application/admin/search-logs.ts';
import type { UnblockAddress } from '#application/admin/unblock-address.ts';
import type { CallerResolver } from '../http/caller.ts';
import { accessFailure } from '../http/errors.ts';
import { sendFailure, sendJson } from '../http/respond.ts';
import { Router } from '../http/router.ts';

export interface SecurityRouteDeps {
  readonly identify: CallerResolver;
  /** The rate limits' counts and blocks; null on a server without them. */
  readonly security: { summary(): object } | null;
  readonly searchLogs: Pick<SearchLogs, 'execute'>;
  readonly unblockAddress: Pick<UnblockAddress, 'execute'>;
}

/** Administration → Security, relative to /api. */
export function securityRoutes(deps: SecurityRouteDeps): Router {
  const admin = (req: IncomingMessage, res: ServerResponse): Caller | null => {
    const r = requireRole(deps.identify(req), 'admin');
    req.resume();
    if (r.ok) return r.value;
    sendFailure(res, accessFailure(r.error));
    return null;
  };
  return new Router()
    .add('GET', '/admin/security', async (req, res) => {
      if (!admin(req, res)) return;
      const events = deps.searchLogs.execute({ cat: 'security', limit: 100 }).entries;
      sendJson(res, 200, { enabled: deps.security !== null, ...deps.security?.summary(), events });
    })
    .add('DELETE', '/admin/security/bans/:ip', async (req, res, p) => {
      const caller = admin(req, res);
      if (!caller) return;
      sendJson(res, 200, deps.unblockAddress.execute({ actor: caller.name, ip: p['ip'] ?? '' }));
    });
}
