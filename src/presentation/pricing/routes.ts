import type { IncomingMessage, ServerResponse } from 'node:http';
import { requireRole } from '#application/access.ts';
import type { ChooseProduct } from '#application/pricing/choose-product.ts';
import type { RefreshPrice } from '#application/pricing/refresh-price.ts';
import type { SearchProducts } from '#application/pricing/search-products.ts';
import { readJsonBody } from '../http/body.ts';
import type { CallerResolver } from '../http/caller.ts';
import { accessFailure, bodyFailure } from '../http/errors.ts';
import { sendFailure, sendJson } from '../http/respond.ts';
import { Router } from '../http/router.ts';
import { NO_SUCH_CARD, priceLinkFailure } from './errors.ts';

export interface PriceLinkRouteDeps {
  readonly identify: CallerResolver;
  readonly searchProducts: Pick<SearchProducts, 'execute'>;
  readonly chooseProduct: Pick<ChooseProduct, 'execute'>;
  readonly refreshPrice: Pick<RefreshPrice, 'execute'>;
}

/** The query string: everything after the first "?". */
const queryOf = (req: IncomingMessage): URLSearchParams => {
  const url = req.url ?? '';
  const at = url.indexOf('?');
  return new URLSearchParams(at < 0 ? '' : url.slice(at + 1));
};

/**
 * A card's price links, as routes relative to /api: the products it could be, choosing one (or
 * turning a price site off), and pricing it now. Each checks who is calling before reading the request.
 */
export function priceLinkRoutes(deps: PriceLinkRouteDeps): Router {
  /** Whether the caller may change cards; else the refusal is sent. */
  const editor = (req: IncomingMessage, res: ServerResponse): boolean => {
    const r = requireRole(deps.identify(req), 'editor');
    if (r.ok) return true;
    req.resume();
    sendFailure(res, accessFailure(r.error));
    return false;
  };

  return new Router()
    .add(
      'GET',
      '/pricing/search',
      async (req, res) => {
        if (!editor(req, res)) return;
        req.resume();
        const query = queryOf(req);
        const cards = query.getAll('card');
        const [cardId] = cards;
        if (cards.length !== 1 || cardId === undefined) return sendFailure(res, NO_SUCH_CARD);
        const q = query.getAll('q');
        const [first] = q;
        const r = await deps.searchProducts.execute({ cardId, query: q.length === 1 ? first?.slice(0, 120) : undefined });
        if (r.ok) sendJson(res, 200, r.value);
        else sendFailure(res, priceLinkFailure(r.error));
      },
      { heavy: { role: 'editor' } },
    )
    .add('POST', '/pricing/link/:id', async (req, res, p) => {
      if (!editor(req, res)) return;
      const sent = await readJsonBody(req);
      if (!sent.ok) return sendFailure(res, bodyFailure(sent.error));
      const r = await deps.chooseProduct.execute({ cardId: p['id'] ?? '', choice: sent.value });
      if (r.ok) sendJson(res, 200, r.value);
      else sendFailure(res, priceLinkFailure(r.error));
    })
    .add('POST', '/pricing/refresh/:id', async (req, res, p) => {
      if (!editor(req, res)) return;
      req.resume();
      const r = await deps.refreshPrice.execute({ cardId: p['id'] ?? '' });
      if (r.ok) sendJson(res, 200, r.value);
      else sendFailure(res, priceLinkFailure(r.error));
    });
}
