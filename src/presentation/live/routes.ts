import { requireRole } from '#application/access.ts';
import type { IdentifyCaller } from '#application/accounts/identify-caller.ts';
import type { LiveLedgerEvents } from '#application/ledger/live-events.ts';
import type { OpenTradeNews } from '#application/open-trades/ports.ts';
import { atLeast, type Role } from '#domain/accounts/role.ts';
import { credentialsOf } from '../accounts/credentials.ts';
import type { CallerResolver } from '../http/caller.ts';
import { accessFailure } from '../http/errors.ts';
import { sendFailure } from '../http/respond.ts';
import { Router } from '../http/router.ts';
import type { StreamGate } from '../http/streams.ts';

const HEARTBEAT_MS = 25_000;

export interface LiveRouteDeps {
  readonly identify: CallerResolver;
  readonly streams: StreamGate;
  readonly ledger: LiveLedgerEvents;
  /** Open trades saved, discarded or recorded, for the pages of editors and administrators. */
  readonly openTrades: Pick<OpenTradeNews, 'subscribe'>;
  /** Asked again before every write: the session or token may have ended. */
  readonly identifyCaller: Pick<IdentifyCaller, 'execute'>;
}

/** Live updates (/events, relative to /api): every change is pushed to every open page, until the session ends. */
export function liveRoutes(deps: LiveRouteDeps): Router {
  return new Router().add('GET', '/events', async (req, res) => {
    req.resume();
    const allowed = requireRole(deps.identify(req), 'viewer');
    if (!allowed.ok) return sendFailure(res, accessFailure(allowed.error));
    // A client that left while it was being identified would never send 'close' again.
    if (res.destroyed) return;
    const gate = deps.streams(req, res);
    if ('refused' in gate) return sendFailure(res, gate.refused);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('event: hello\ndata: {}\n\n');
    const sent = credentialsOf(req);
    let stopped = false;
    // Writes go out one at a time and in order, each after checking the session or token still works.
    let queue = Promise.resolve();
    const whileAllowed = (write: () => void, needs?: Role) => {
      queue = queue.then(async () => {
        if (stopped) return;
        try {
          const { identity } = await deps.identifyCaller.execute(sent);
          if (stopped) return;
          if (!identity) stop();
          else if (!needs || atLeast(identity.role, needs)) write();
        } catch {
          stop();
        }
      });
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(heartbeat);
      unsubscribe();
      unsubscribeTrades();
      gate.release();
      res.end();
    };
    const unsubscribe = deps.ledger.subscribe((event) => whileAllowed(() => res.write(`data: ${JSON.stringify(event)}\n\n`)));
    // Open trades are for those who can edit: viewers never hear of them.
    const unsubscribeTrades = deps.openTrades.subscribe((c) => whileAllowed(() => res.write(`data: ${JSON.stringify({ type: 'openTrade', ...c })}\n\n`), 'editor'));
    // A connection that broke is closed (the page reconnects), never left to throw.
    const heartbeat = setInterval(() => whileAllowed(() => res.write(': ping\n\n')), HEARTBEAT_MS);
    res.on('close', stop);
  });
}
