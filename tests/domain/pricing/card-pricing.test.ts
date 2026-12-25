import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Answer, checkedPair, dailyEntry, type DayPrice, dayPrice, pricedPatch, sealedDayPrice, sealedEntry, sealedPatch } from '#domain/pricing/card-pricing.ts';
import type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';
import type { PricedCard } from '#domain/pricing/priced-card.ts';
import { PagePriceBlend } from '#infrastructure/pricing/page-price-blend.ts';

const blend = new PagePriceBlend();
const method = blend.settings(null);
const AT = '2026-10-03T15:00:00.000Z';
const link = { source: 'pricecharting', id: '1' } as const;
const pair = { source: 'tcgplayer', id: '2' } as const;
const answered = (usd: number | null, grades?: Record<string, number>): Answer => ({ ok: true, quote: { usd, image: null, ...(grades ? { grades } : {}) } });
const failed: Answer = { ok: false, message: 'paused', gone: false };
const card = (over: Record<string, unknown> = {}): PricedCard => ({ name: 'Lapras', number: '131/128', status: 'binder', prices: [], pricing: { ...link }, ...over });
const price = (c: PricedCard, main: Answer | null, other: Answer | null, o: { cat?: CatalogQuote | null; pcOut?: string | null } = {}) =>
  dayPrice(c, { link, pair, main, other, cat: o.cat ?? null, tcq: null }, { blend, method, pcOut: o.pcOut ?? null, at: AT });
const priced = (r: ReturnType<typeof price>): DayPrice => {
  assert.ok(!('failed' in r));
  return r;
};
const entryFor = (c: PricedCard, day: DayPrice) => {
  assert.ok(day.best);
  return dailyEntry(c, { ...day, best: day.best }, { link, pair, cat: null, fx: 1.4, at: AT, date: '2026-10-03', id: 'e1' });
};

describe('the day’s price for a card', () => {
  it('blends the two sites and writes it down in CAD', () => {
    const day = priced(price(card(), answered(10), answered(12)));
    assert.equal(day.best?.usd, 11);
    assert.partialDeepStrictEqual(entryFor(card(), day), { id: 'e1', amount: 15.4, currency: 'CAD', usd: 11, where: 'Blend', auto: true, quotes: { pricecharting: 10, tcgplayer: 12 } });
    assert.match(entryFor(card(), day).note ?? '', /^Daily update · blend of .* at 1\.4000$/);
  });

  it('gives a graded card PriceCharting’s price for its grade, or the nearest', () => {
    const slab = card({ grader: 'PSA', grade: '10' });
    const exact = priced(price(slab, answered(10, { 'PSA 10': 90 }), answered(12)));
    assert.equal(exact.best?.usd, 90);
    assert.match(entryFor(slab, exact).note ?? '', /PriceCharting's PSA 10 price US\$90\.00 at/);
    const near = card({ grader: 'CGC', grade: '9' });
    const nearest = priced(price(near, answered(10, { 'Grade 9': 40 }), null));
    assert.equal(nearest.graded?.usd, 40);
    if (!nearest.graded?.exact) assert.match(entryFor(near, nearest).note ?? '', /the nearest it has to CGC 9/);
    const none = priced(price(slab, answered(10, {}), null));
    assert.match(entryFor(slab, none).note ?? '', /no graded price on PriceCharting, so the ungraded price/);
  });

  it('keeps a graded card’s last price while PriceCharting is out', () => {
    const slab = card({ grader: 'PSA', grade: '10' });
    assert.deepEqual(price(slab, failed, answered(12)), { failed: 'paused' });
    const unmatched = dayPrice(slab, { link: null, pair: null, main: null, other: null, cat: null, tcq: null }, { blend, method, pcOut: 'Cooling down.', at: AT });
    assert.deepEqual(unmatched, { failed: 'Cooling down. A graded card keeps its last price until PriceCharting answers.' });
  });

  it('leaves out the card database’s price for another set than PriceCharting’s product', () => {
    const cat = { tcgdexId: 'x', set: 'Base Set', tcgplayer: { usd: 300, productId: '2' } } as unknown as CatalogQuote;
    const product = { ...link, set: 'Pokemon 30th Celebration', title: 'Lapras' };
    const c = card({ set: '30th Celebration', pricing: product });
    const day = priced(dayPrice(c, { link: product, pair: null, main: answered(10), other: null, cat, tcq: null }, { blend, method, pcOut: null, at: AT }));
    assert.deepEqual(day.leftOut, ['tcgplayer']);
    assert.deepEqual(day.quotes, { pricecharting: 10 });
    assert.ok(day.mismatch);
  });

  it('notes sources that disagree wildly, unless the person said they are right', () => {
    const day = priced(price(card(), answered(10), answered(100)));
    assert.equal(day.disagree?.sig, 'pricecharting:1|tcgplayer:2|');
    assert.equal(priced(price(card({ pricesDisagreeIgnored: day.disagree?.sig }), answered(10), answered(100))).disagree, null);
  });

  it('takes no TCGplayer price the person turned off', () => {
    const c = card({ pricing: { ...link, pair: { source: 'tcgplayer', off: true } } });
    const cat = { tcgdexId: 'x', set: '', tcgplayer: { usd: 5, productId: null } } as unknown as CatalogQuote;
    const day = priced(dayPrice(c, { link: { ...link, pair: { source: 'tcgplayer', off: true } }, pair: null, main: answered(10), other: null, cat, tcq: null }, { blend, method, pcOut: null, at: AT }));
    assert.deepEqual(day.quotes, { pricecharting: 10 });
  });

  it('keeps what the other site said on the pair', () => {
    assert.equal(checkedPair(pair, { ok: false, message: 'gone', gone: true }, AT), null);
    assert.deepEqual(checkedPair(pair, failed, AT), { ...pair, checkedAt: AT, error: 'paused' });
    assert.deepEqual(checkedPair(pair, answered(null), AT), { ...pair, checkedAt: AT, error: 'TCGplayer has no price for this printing of the card.' });
    assert.deepEqual(checkedPair(pair, answered(1), AT), { ...pair, checkedAt: AT, error: null });
  });
});

describe('the change a price makes', () => {
  const input = { link, info: null, mainError: null, priced: true, pair: {}, disagree: null, image: null, cat: null, tcq: null, entry: null, checkedAt: AT, date: '2026-10-03', cutoff: '2026-09-03' };

  it('logs the entry, the check and the picture, filling blank details', () => {
    const entry = entryFor(card(), priced(price(card(), answered(10), null)));
    const { patch, notes } = pricedPatch(card(), { ...input, entry, image: { id: 'img', url: 'https://example/a.jpg' }, info: { set: '30th Celebration', released: '2026-09-16', rarity: null } });
    assert.deepEqual(patch['prices'], [entry]);
    assert.partialDeepStrictEqual(patch['pricing'], { checkedAt: AT, error: null, imageUrl: 'https://example/a.jpg' });
    assert.equal(patch['officialImageId'], 'img');
    assert.equal(patch['set'], '30th Celebration');
    assert.match(notes[0] ?? '', /from PriceCharting$/);
  });

  it('says when the site has no price', () => {
    const { patch } = pricedPatch(card(), { ...input, priced: false });
    assert.partialDeepStrictEqual(patch['pricing'], { error: "PriceCharting has no price for this printing of the card. If it's the wrong product, choose another." });
  });

  it('fills what is still blank from TCGplayer’s catalog', () => {
    const tcq = { productId: '2', usd: 1, name: 'Lapras', number: '1', set: 'x', url: '', rarity: 'Rare', released: '2026-01-01' };
    const { patch, notes } = pricedPatch(card(), { ...input, tcq });
    assert.deepEqual([patch['rarity'], patch['released']], ['Rare', '2026-01-01']);
    assert.match(notes[0] ?? '', /rarity Rare, released 2026-01-01 from TCGplayer$/);
  });
});

describe('a sealed item’s price', () => {
  it('combines its two sites and names a product chosen by id', () => {
    const { quotes, picked } = sealedDayPrice({ tcgUsd: 100, pcUsd: 110 }, { blend, method });
    assert.equal(picked?.usd, 105);
    assert.ok(picked);
    const entry = sealedEntry(picked, quotes, { fx: 1.4, at: AT, date: '2026-10-03', id: 'e1' });
    assert.equal(entry.amount, 147);
    const item = card({ kind: 'sealed', pricing: { source: 'tcgplayer', id: '9', pair: { source: 'pricecharting', id: '7' } } });
    const patch = sealedPatch(item, { entry, tcgError: null, pcError: null, pcLinked: true, pcProduct: { title: 'Box', set: 'Set' } as never, image: null, checkedAt: AT, date: '2026-10-03', cutoff: '2026-09-03' });
    assert.partialDeepStrictEqual(patch['pricing'], { error: null, pair: { id: '7', title: 'Box', set: 'Set', checkedAt: AT, error: null } });
    assert.equal(sealedDayPrice({ tcgUsd: null, pcUsd: null }, { blend, method }).picked, null);
  });
});
