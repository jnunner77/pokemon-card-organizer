import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TodaysPrices } from '#application/pricing/todays-prices.ts';
import type { AnyCardToPrice } from '#application/catalog/ports.ts';
import { printingsOf } from '#domain/catalog/any-card.ts';
import type { TcgdexCard } from '#domain/catalog/tcgdex.ts';
import { PagePriceBlend } from '#infrastructure/pricing/page-price-blend.ts';
import { product, setUp } from './fixtures.ts';

const card = { id: 'x-1', localId: '131', name: 'Lapras', set: { id: 'x', name: '30th Celebration' } } as unknown as TcgdexCard;
const asked: AnyCardToPrice = { card, setCode: '30C', total: 128, parentSet: null, printings: printingsOf(card) };

describe('today’s prices for any card', () => {
  it('uses PriceCharting and TCGplayer’s catalog, or says why not', async () => {
    const t = setUp();
    t.pc.products.set('100', product('100', { number: '131' }));
    const prices = new TodaysPrices(new PagePriceBlend(), {
      lookupProducts: (q) => t.sources.lookupProducts(q),
      lookupTcgplayer: (c, id) => t.sources.lookupTcgplayer(c, id),
      savedRates: () => ({ usd: 1.4 }),
      priceMethod: () => t.schedule.priceMethod(),
    });
    const found = await prices.price(asked);
    assert.equal(found.printings[0]?.printing.price?.cad, 14);
    t.pc.paused = 'Cooling down.';
    assert.deepEqual((await prices.price(asked)).notes, ['No PriceCharting prices: Cooling down. TCGplayer gives prices meanwhile.']);
  });

  it('has nothing to add without automatic prices', async () => {
    const found = await new TodaysPrices(new PagePriceBlend()).price(asked);
    assert.deepEqual(found.rates, { usd: 1.37 });
    assert.deepEqual(found.notes, []);
  });
});
