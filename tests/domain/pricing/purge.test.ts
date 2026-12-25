import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PricedCard } from '#domain/pricing/priced-card.ts';
import { withoutPriceCharting } from '#domain/pricing/purge.ts';
import { PagePriceBlend } from '#infrastructure/pricing/page-price-blend.ts';

const blend = new PagePriceBlend();
const without = (card: PricedCard) => withoutPriceCharting(card, blend, blend.settings(null));
const entry = (over: Record<string, unknown>) => ({ type: 'market', amount: 14, currency: 'CAD', date: '2026-10-01', auto: true, usd: 10, ...over });

describe('taking PriceCharting off a card', () => {
  it('makes TCGplayer’s product the main one, re-prices or removes its entries and drops its picture', () => {
    const purged = without({
      officialImageId: 'img',
      pricing: { source: 'pricecharting', id: '1', imageUrl: 'https://pricecharting.example/a.jpg', pair: { source: 'tcgplayer', id: '2' } },
      prices: [entry({ where: 'PriceCharting', quotes: { pricecharting: 10 } }), entry({ where: 'Blend', quotes: { pricecharting: 10, tcgplayer: 20 } }), { type: 'market', amount: 1, currency: 'CAD', where: 'PriceCharting' }],
    });
    assert.ok(purged);
    assert.equal(purged.picture, 'img');
    assert.equal(purged.patch['officialImageId'], null);
    assert.deepEqual([purged.prices, purged.removed], [2, 1]);
    assert.partialDeepStrictEqual(purged.patch['pricing'], { source: 'tcgplayer', id: '2', pair: null, imageUrl: null });
    assert.partialDeepStrictEqual(purged.patch['prices'], [{ where: 'TCGplayer', usd: 20, amount: 28 }, { amount: 1 }]);
  });

  it('is null when there is nothing of PriceCharting’s', () => {
    assert.equal(without({ pricing: { source: 'tcgplayer', id: '2' }, prices: [entry({ where: 'TCGplayer', quotes: { tcgplayer: 10 } })] }), null);
  });
});
