import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Caller } from '#application/access.ts';
import { err, ok } from '#shared/result.ts';
import { type PriceLinkError } from '#presentation/pricing/errors.ts';
import { type PriceLinkRouteDeps, priceLinkRoutes } from '#presentation/pricing/routes.ts';
import { json, serve } from '../fixtures.ts';

/** Routes with use cases that record what they were asked and answer `failure` when given; the caller comes from the X-Role header. */
async function setUp(failure?: PriceLinkError) {
  const asked: unknown[] = [];
  const record = <T>(answer: T) => ({ execute: async (input: unknown) => (asked.push(input), failure ? err(failure) : ok(answer)) });
  const routes = priceLinkRoutes({
    identify: (req) => {
      const role = req.headers['x-role'];
      return role === 'viewer' || role === 'editor' ? ({ name: 'justin', role } satisfies Caller) : null;
    },
    searchProducts: record({ candidates: [] }) as PriceLinkRouteDeps['searchProducts'],
    chooseProduct: record({ outcome: 'updated', card: { id: 'c1' } }) as PriceLinkRouteDeps['chooseProduct'],
    refreshPrice: record({ outcome: 'noPrice', card: { id: 'c1' } }) as PriceLinkRouteDeps['refreshPrice'],
  });
  return { base: await serve(routes.handle), asked, routes };
}

const as = (role: string, init: RequestInit = {}): RequestInit => {
  const headers = new Headers(init.headers);
  headers.set('X-Role', role);
  return { ...init, headers };
};
const answer = async (r: Response) => [r.status, await r.json()];

describe('price link routes', () => {
  it('check who is calling before reading anything', async () => {
    const { base, asked } = await setUp();
    const bad: RequestInit = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' };
    assert.deepEqual(await answer(await fetch(`${base}/pricing/link/c1`, bad)), [401, { error: 'Please sign in', code: 'signin' }]);
    assert.deepEqual(await answer(await fetch(`${base}/pricing/link/c1`, as('viewer', bad))), [403, { error: 'You have view-only access.', code: 'forbidden' }]);
    assert.equal((await fetch(`${base}/pricing/search?card=c1`, as('viewer'))).status, 403);
    assert.equal((await fetch(`${base}/pricing/refresh/c1`, as('viewer', { method: 'POST' }))).status, 403);
    assert.deepEqual(asked, []);
  });

  it('search, choose and refresh', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await answer(await fetch(`${base}/pricing/search?card=c1&q=${'x'.repeat(200)}`, as('editor'))), [200, { candidates: [] }]);
    assert.deepEqual(await answer(await fetch(`${base}/pricing/link/c1`, as('editor', json({ source: 'off' })))), [200, { outcome: 'updated', card: { id: 'c1' } }]);
    assert.deepEqual(await answer(await fetch(`${base}/pricing/refresh/c1`, as('editor', { method: 'POST' }))), [200, { outcome: 'noPrice', card: { id: 'c1' } }]);
    assert.equal((await fetch(`${base}/pricing/search?card=c1&q=a&q=b`, as('editor'))).status, 200);
    assert.equal((await fetch(`${base}/pricing/link/c1`, as('editor', { method: 'POST' }))).status, 200);
    assert.deepEqual(asked, [{ cardId: 'c1', query: 'x'.repeat(120) }, { cardId: 'c1', choice: { source: 'off' } }, { cardId: 'c1' }, { cardId: 'c1', query: undefined }, { cardId: 'c1', choice: undefined }]);
  });

  it('answer 404 without exactly one card, and 400 for a body that is not JSON', async () => {
    const { base, asked } = await setUp();
    for (const query of ['', '?card=a&card=b']) assert.deepEqual(await answer(await fetch(`${base}/pricing/search${query}`, as('editor'))), [404, { error: 'No such card', code: 'not_found' }]);
    const bad = await fetch(`${base}/pricing/link/c1`, as('editor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }));
    assert.deepEqual(await answer(bad), [400, { error: "The request body isn't valid JSON", code: 'invalid_argument' }]);
    assert.deepEqual(asked, []);
  });

  it('answer each error in its own words', async () => {
    const sealed = 'A sealed item keeps the TCGplayer product it was added with; only its PriceCharting product can be chosen.';
    const cases: [PriceLinkError, number, string, string][] = [
      [{ code: 'CARD_NOT_FOUND' }, 404, 'not_found', 'No such card'],
      [{ code: 'PRICES_OFF' }, 503, 'unavailable', 'Automatic pricing is turned off on this server'],
      [{ code: 'INVALID_CHOICE', message: 'Invalid input' }, 400, 'invalid_argument', 'Invalid input'],
      [{ code: 'INVALID_DOCUMENT', message: 'cards: bad' }, 400, 'invalid_argument', 'cards: bad'],
      [{ code: 'NOT_MATCHED' }, 400, 'invalid_argument', 'Match the card on one price site first.'],
      [{ code: 'SEALED_HAS_NO_PREFERENCE' }, 400, 'invalid_argument', "A sealed item is priced by the ledger's method; TCGplayer's price alone is only for cards."],
      [{ code: 'SOLD_OR_TRADED' }, 400, 'invalid_argument', "A sold or traded item isn't priced, so its PriceCharting product can't be changed."],
      [{ code: 'SEALED_KEEPS_PRODUCT' }, 400, 'invalid_argument', sealed],
      [{ code: 'INVALID_PRODUCT_ID' }, 400, 'invalid_argument', 'Not a PriceCharting product id.'],
      [{ code: 'NOT_LINKED_TO_TCGPLAYER' }, 400, 'invalid_argument', 'Not linked to a TCGplayer product: add it with Add sealed first.'],
      [{ code: 'PRODUCT_GONE', message: 'gone' }, 502, 'upstream_error', 'gone'],
      [{ code: 'SOURCE_REFUSED', message: 'refused' }, 502, 'upstream_error', 'refused'],
      [{ code: 'NO_TOKEN', message: 'no token' }, 502, 'upstream_error', 'no token'],
      [{ code: 'SITE_OUT', message: 'out' }, 502, 'upstream_error', 'out'],
      [{ code: 'SOURCE_UNAVAILABLE', message: 'down' }, 502, 'upstream_error', 'down'],
    ];
    for (const [failure, status, code, message] of cases) {
      const { base } = await setUp(failure);
      assert.deepEqual(await answer(await fetch(`${base}/pricing/refresh/c1`, as('editor', { method: 'POST' }))), [status, { error: message, code }]);
    }
  });

  it('put only the search under the heavy limit', async () => {
    const { routes } = await setUp();
    assert.deepEqual(routes.heavyLimit('GET', '/pricing/search'), { role: 'editor' });
    assert.equal(routes.heavyLimit('POST', '/pricing/link/c1'), null);
    assert.equal(routes.heavyLimit('POST', '/pricing/refresh/c1'), null);
  });
});
