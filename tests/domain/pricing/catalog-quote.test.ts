import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TcgdexCard } from '#domain/catalog/tcgdex.ts';
import { catalogQuoteFrom } from '#domain/pricing/catalog-quote.ts';

const td: TcgdexCard = {
  id: 'sv-1',
  localId: '1',
  name: 'Lapras',
  image: 'https://assets.tcgdex.net/x',
  set: { id: 'sv', name: '151' },
  variants_detailed: [
    { type: 'normal', thirdParty: { tcgplayer: 10 }, pricing: { tcgplayer: { normal: { marketPrice: 2 } } } },
    { type: 'reverse', foil: 'pokeball', thirdParty: { tcgplayer: 20 }, pricing: { tcgplayer: { holofoil: { marketPrice: 8 } } } },
  ],
};

describe("TCGdex's quote for a card", () => {
  it('prices a plain card from its variant, with its plain products', () => {
    const q = catalogQuoteFrom(td, 'sv-1', { variant: '' });
    assert.deepEqual(q.tcgplayer, { usd: 2, productId: '10' });
    assert.equal(q.special, false);
    assert.equal(q.variant, null);
    assert.deepEqual(q.plainProducts, ['10']);
    assert.equal(q.fallbackImage, 'https://assets.tcgdex.net/x/high.png');
  });

  it('prices a special variant from its own product, and says which', () => {
    const q = catalogQuoteFrom(td, 'sv-1', { variant: 'Poke Ball' });
    assert.deepEqual(q.tcgplayer, { usd: 8, productId: '20' });
    assert.equal(q.tcgplayerProduct, '20');
    assert.equal(q.variant, 'Poké Ball reverse');
  });

  it("doesn't price a variant TCGdex doesn't list", () => {
    const q = catalogQuoteFrom(td, 'sv-1', { variant: 'Cosmos Holo' });
    assert.equal(q.unknownVariant, true);
    assert.equal(q.tcgplayer, null);
    assert.equal(q.tcgplayerProduct, null);
  });
});
