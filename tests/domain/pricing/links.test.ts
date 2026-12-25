import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { keptPair, matchedProducts, type PriceLink, priceLinkOf, relinked } from '#domain/pricing/links.ts';
import type { Candidate } from '#domain/pricing/products.ts';

const tg: Candidate = { source: 'tcgplayer', id: '5', url: 'u', title: 'Lapras', set: '151', number: '131', usd: 2, thumb: null };
const pc: Candidate = { ...tg, source: 'pricecharting', id: '9' };
const AT = '2026-10-18T12:00:00.000Z';

describe('a card\'s links', () => {
  it('keeps a pair the person decided on', () => {
    assert.equal(keptPair({ source: 'tcgplayer', off: true })?.off, true);
    assert.equal(keptPair({ source: 'tcgplayer', id: '1', linkedBy: 'user' })?.id, '1');
    assert.equal(keptPair({ source: 'tcgplayer', id: '1', linkedBy: 'auto' }), null);
  });

  it('starts a fresh link or merges into it', () => {
    const p: PriceLink = { source: 'pricecharting', id: '1', imageUrl: 'i', prefer: 'tcgplayer', catalog: { tcgdexId: 'x' }, pair: { source: 'tcgplayer', off: true } };
    assert.deepEqual(relinked(p, { source: 'none' }, true), { imageUrl: 'i', catalog: { tcgdexId: 'x' }, prefer: 'tcgplayer', pair: { source: 'tcgplayer', off: true }, source: 'none' });
    assert.deepEqual(relinked(p, { error: 'e' }, false), { ...p, error: 'e' });
    assert.deepEqual(relinked(null, { error: 'e' }, false), { source: 'none', error: 'e' });
  });

  it('reads only a real pricing', () => {
    assert.equal(priceLinkOf({ pricing: { source: 'off' } })?.source, 'off');
    assert.equal(priceLinkOf({ pricing: { source: 'ebay' } }), null);
    assert.equal(priceLinkOf({}), null);
  });
});

describe('the products an automatic match finds', () => {
  it("puts PriceCharting's product first, with TCGplayer's as its pair", () => {
    const r = matchedProducts({}, null, { match: pc, candidates: [pc] }, tg, AT);
    assert.equal(r.match?.id, '9');
    assert.equal(r.pair?.id, '5');
    assert.equal(r.pair?.linkedBy, 'auto');
  });

  it("takes TCGplayer's when PriceCharting has no certain match, noting it was looked for", () => {
    const r = matchedProducts({}, null, { match: null, candidates: [pc] }, tg, AT);
    assert.equal(r.match?.id, '5');
    assert.deepEqual(r.pair, { source: 'pricecharting', id: null, checkedAt: AT });
    assert.equal(matchedProducts({}, null, null, tg, AT).pair, undefined);
  });

  it('else offers PriceCharting\'s candidates', () => {
    const r = matchedProducts({}, null, { match: null, candidates: Array<Candidate>(10).fill(pc) }, null, AT);
    assert.equal(r.match, null);
    assert.equal(r.candidates.length, 8);
  });
});
