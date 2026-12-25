import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PricedCard } from '#domain/pricing/priced-card.ts';
import { rebuiltPrices } from '#domain/pricing/rebuild.ts';
import { PagePriceBlend } from '#infrastructure/pricing/page-price-blend.ts';

const blend = new PagePriceBlend();
const entry = (over: Record<string, unknown> = {}) => ({ type: 'market', amount: 14, currency: 'CAD', date: '2026-10-01', auto: true, usd: 10, quotes: { pricecharting: 10, tcgplayer: 12 }, ...over });
const card = (over: Record<string, unknown> = {}): PricedCard => ({ name: 'Lapras', number: '1', status: 'binder', prices: [entry()], ...over });

describe('rebuilding the past daily prices', () => {
  it('works each entry out again and totals the held cards', () => {
    const cards = [
      { id: 'a', card: card() },
      { id: 'sold', card: card({ status: 'sold' }) },
      { id: 'graded', card: card({ prices: [entry({ grade: 'PSA 10' })] }) },
    ];
    const { summary, patches } = rebuiltPrices(cards, blend, blend.settings(null));
    assert.deepEqual(patches.map((p) => p.id), ['a', 'sold']);
    assert.equal(summary.cards, 2);
    assert.equal(summary.prices, 2);
    assert.equal(summary.valueBefore, 28);
    assert.equal(summary.valueAfter, 29.4);
    assert.deepEqual(summary.biggest[0], { card: 'Lapras 1', before: 14, after: 15.4 });
    assert.equal(summary.copy, null);
  });

  it('changes nothing when the prices already match', () => {
    const { summary, patches } = rebuiltPrices([{ id: 'a', card: card({ prices: [entry({ amount: 15.4, usd: 11 })] }) }], blend, blend.settings(null));
    assert.deepEqual([summary.cards, patches.length], [0, 0]);
  });
});
