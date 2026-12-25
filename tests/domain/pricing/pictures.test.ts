import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';
import { plainProductLinked, wrongPrinting } from '#domain/pricing/links.ts';
import { hostOf, needsPicture, pictureUrls } from '#domain/pricing/pictures.ts';

const cat = (over: Record<string, unknown> = {}) => ({ special: false, tcgplayerProduct: '5', fallbackImage: 'https://dex/high.png', plainProducts: ['5'], tcgplayer: null, ...over }) as unknown as CatalogQuote;
const link = { source: 'tcgplayer', id: '7' } as const;

describe('a card’s picture', () => {
  it('tries the main product’s, then TCGplayer’s, then TCGdex’s', () => {
    assert.deepEqual(pictureUrls({}, cat(), null, null, 'https://main', null), ['https://main', 'https://tcgplayer-cdn.tcgplayer.com/product/5_in_1000x1000.jpg', 'https://dex/high.png']);
  });

  it('keeps a PriceCharting picture, and pictures a special variant by its own product', () => {
    assert.deepEqual(pictureUrls({ officialImageId: 'a', pricing: { source: 'none', imageUrl: 'https://pricecharting/a' } }, cat(), null, null, null), []);
    assert.deepEqual(pictureUrls({}, cat({ special: true }), link, null, 'https://main'), ['https://main']);
  });

  it('is wanted when missing, gone or TCGdex’s smaller one', () => {
    const has = () => true;
    assert.equal(needsPicture({}, has), true);
    assert.equal(needsPicture({ officialImageId: 'a' }, has), false);
    assert.equal(needsPicture({ officialImageId: 'a' }, () => false), true);
    assert.equal(needsPicture({ officialImageId: 'a', pricing: { source: 'none', imageUrl: 'https://assets.tcgdex.net/a' } }, has), true);
    assert.equal(needsPicture({ status: 'sold' }, has), false);
    assert.equal(needsPicture({ pricing: { source: 'off' } }, has), false);
  });

  it('names its host', () => {
    assert.equal(hostOf('https://Tcgplayer-CDN.tcgplayer.com/a/b?c'), 'tcgplayer-cdn.tcgplayer.com');
  });
});

describe('links that are another product', () => {
  it('finds an automatic link to another printing', () => {
    assert.equal(wrongPrinting({ variant: 'Holo', pricing: { source: 'pricecharting', id: '1', title: 'Lapras [Reverse Holo]' } }), 'main');
    assert.equal(wrongPrinting({ variant: 'Holo', pricing: { source: 'tcgplayer', id: '2', pair: { source: 'pricecharting', id: '1', title: 'Lapras [Reverse Holo]' } } }), 'pair');
    assert.equal(wrongPrinting({ variant: 'Holo', pricing: { source: 'pricecharting', id: '1', linkedBy: 'user', title: 'Lapras [Reverse Holo]' } }), null);
  });

  it('finds a special variant linked to the plain card’s product', () => {
    assert.equal(plainProductLinked({ pricing: { source: 'tcgplayer', id: '5' } }, cat({ special: true })), 'main');
    assert.equal(plainProductLinked({ pricing: { source: 'none', pair: { source: 'tcgplayer', id: '5' } } }, cat({ special: true })), 'pair');
    assert.equal(plainProductLinked({ pricing: { source: 'tcgplayer', id: '5' } }, cat()), null);
  });
});
