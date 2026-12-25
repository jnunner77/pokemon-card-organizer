import type { IncomingMessage, ServerResponse } from 'node:http';
import { type Caller, requireRole, type Role } from '#application/access.ts';
import type { DismissRunProblem } from '#application/pricing/dismiss-run-problem.ts';
import type { PurgePriceCharting } from '#application/pricing/purge-pricecharting.ts';
import type { ReadRunLog } from '#application/pricing/read-run-log.ts';
import type { RebuildPastPrices } from '#application/pricing/rebuild-past-prices.ts';
import type { StartPriceUpdate } from '#application/pricing/start-price-update.ts';
import type { StopPriceUpdate } from '#application/pricing/stop-price-update.ts';
import type { TokenState } from '#domain/admin/pricecharting-token.ts';
import { readJsonBody } from '../http/body.ts';
import type { CallerResolver } from '../http/caller.ts';
import { accessFailure, bodyFailure } from '../http/errors.ts';
import { sendFailure, sendJson, sendNoContent } from '../http/respond.ts';
import { Router } from '../http/router.ts';
import { priceRunFailure } from './errors.ts';
import { runRequestFrom } from './parse.ts';

export interface PriceRunRouteDeps {
  readonly identify: CallerResolver;
  /** Null on a server without automatic prices. */
  readonly updates: {
    readonly start: Pick<StartPriceUpdate, 'execute'>;
    readonly stop: Pick<StopPriceUpdate, 'execute'>;
    readonly dismiss: Pick<DismissRunProblem, 'execute'>;
  } | null;
  readonly readRunLog: Pick<ReadRunLog, 'execute'>;
  readonly rebuild: Pick<RebuildPastPrices, 'execute'> | null;
  /** Null without automatic prices or PriceCharting. */
  readonly purge: {
    readonly purge: Pick<PurgePriceCharting, 'execute'>;
    readonly tokenState: () => TokenState;
  } | null;
}

/**
 * The daily price update's routes, relative to /api: run it, stop it, dismiss its problem, read its
 * log; and, for administrators, rebuild past prices and remove PriceCharting's data. Each checks
 * who is calling before reading the request.
 */
export function priceRunRoutes(deps: PriceRunRouteDeps): Router {
  /** The caller when they may do this; else the refusal is sent and null returned. */
  const allowed = (req: IncomingMessage, res: ServerResponse, role: Role): Caller | null => {
    const r = requireRole(deps.identify(req), role);
    if (r.ok) return r.value;
    req.resume();
    sendFailure(res, accessFailure(r.error));
    return null;
  };
  const off = (res: ServerResponse) => sendFailure(res, priceRunFailure({ code: 'PRICES_OFF' }));

  return new Router()
    .add(
      'POST',
      '/pricing/run',
      async (req, res) => {
        const caller = allowed(req, res, 'editor');
        if (!caller) return;
        const sent = await readJsonBody(req);
        if (!sent.ok) return sendFailure(res, bodyFailure(sent.error));
        if (!deps.updates) return off(res);
        const asked = runRequestFrom(sent.value);
        if (!asked.ok) return sendFailure(res, priceRunFailure(asked.error));
        sendJson(res, 202, deps.updates.start.execute({ actor: caller.name, ...asked.value }));
      },
      { heavy: { role: 'editor' } },
    )
    .add('POST', '/pricing/stop', async (req, res) => {
      const caller = allowed(req, res, 'editor');
      if (!caller) return;
      req.resume();
      if (!deps.updates) return off(res);
      sendJson(res, 200, { stopped: deps.updates.stop.execute({ by: caller.name }) });
    })
    .add('POST', '/pricing/dismiss', async (req, res) => {
      const caller = allowed(req, res, 'editor');
      if (!caller) return;
      req.resume();
      if (!deps.updates) return off(res);
      deps.updates.dismiss.execute({ by: caller.name });
      sendNoContent(res);
    })
    .add('GET', '/pricing/log', async (req, res) => {
      if (!allowed(req, res, 'editor')) return;
      req.resume();
      sendJson(res, 200, deps.readRunLog.execute());
    })
    .add(
      'POST',
      '/admin/pricing/rebuild',
      async (req, res) => {
        const caller = allowed(req, res, 'admin');
        if (!caller) return;
        const sent = await readJsonBody(req);
        if (!sent.ok) return sendFailure(res, bodyFailure(sent.error));
        if (!deps.rebuild) return sendFailure(res, priceRunFailure({ code: 'PRICES_UNAVAILABLE' }));
        const r = await deps.rebuild.execute({ actor: caller.name, apply: applyFrom(sent.value) });
        if (r.ok) sendJson(res, 200, r.value);
        else sendFailure(res, priceRunFailure(r.error));
      },
      { heavy: { role: 'admin' } },
    )
    .add(
      'POST',
      '/admin/pricing/purge-pricecharting',
      async (req, res) => {
        const caller = allowed(req, res, 'admin');
        if (!caller) return;
        req.resume();
        if (!deps.purge) return sendFailure(res, priceRunFailure({ code: 'PRICECHARTING_UNAVAILABLE' }));
        const r = await deps.purge.purge.execute({ actor: caller.name });
        if (r.ok) sendJson(res, 200, { ...r.value, pricecharting: deps.purge.tokenState() });
        else sendFailure(res, priceRunFailure(r.error));
      },
      { heavy: { role: 'admin' } },
    );
}

const applyFrom = (body: unknown): boolean => typeof body === 'object' && body !== null && 'apply' in body && body.apply === true;
