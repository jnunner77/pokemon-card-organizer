import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TcgProduct } from '#domain/catalog/tcgplayer.ts';
import { candidateGroups, chooseProduct, tcgPrice, tcgplayerQuote, variantFits } from '#domain/pricing/tcgplayer-products.ts';

const product = (productId: number, name: string, number = '131/165'): TcgProduct => ({ productId, name, groupId: 1, extendedData: [{ name: 'Number', value: number }] });

describe("a card's sets in TCGplayer's catalog", () => {
  const groups = [
    { groupId: 1, name: 'SV: Scarlet & Violet 151', abbreviation: 'MEW' },
    { groupId: 2, name: 'SV: Scarlet & Violet 151 Trainer Gallery' },
    { groupId: 3, name: 'SV01: Scarlet & Violet Base Set' },
  ];
  it('lists exact matches by name or code before near ones', () => {
    const tiers = candidateGroups(groups, { set: 'Scarlet & Violet 151' });
    assert.deepEqual(tiers.map((t) => t.map((g) => g.groupId)), [[1], [2]]);
    assert.deepEqual(candidateGroups(groups, { setCode: 'mew' }).map((t) => t.map((g) => g.groupId)), [[1]]);
    assert.deepEqual(candidateGroups(groups, {}), []);
  });
});

describe('the product in a set', () => {
  it('matches the number, name and bracket variant, only when exactly one fits', () => {
    const all = [product(1, 'Lapras'), product(2, 'Lapras (Poke Ball Pattern)'), product(3, 'Lapras (Master Ball Pattern)')];
    const card = { name: 'Lapras', number: '131' };
    assert.equal(chooseProduct(all, card)?.productId, 1);
    assert.equal(chooseProduct(all, { ...card, variant: 'Poke Ball' })?.productId, 2);
    assert.equal(chooseProduct(all, { ...card, variant: 'Master Ball' })?.productId, 3);
    assert.equal(chooseProduct([product(1, 'Lapras'), product(4, 'Lapras')], card), null);
    assert.equal(chooseProduct(all, card, '3')?.productId, 3);
    assert.equal(variantFits('Reverse Holo', ''), true);
    assert.equal(variantFits('Poke Ball', ''), false);
  });
});

describe('the price for the printing', () => {
  const prices = [
    { productId: 1, subTypeName: 'Normal', marketPrice: 1.234 },
    { productId: 1, subTypeName: 'Reverse Holofoil', marketPrice: 3 },
    { productId: 2, subTypeName: 'Holofoil', marketPrice: 9 },
  ];
  it('takes the same printing first, to the cent', () => {
    assert.equal(tcgPrice(prices, 1, { kind: 'normal', first: false, strict: true }, false), 1.23);
    assert.equal(tcgPrice(prices, 1, { kind: 'reverse', first: false, strict: true }, false), 3);
    assert.equal(tcgPrice(prices, 2, { kind: 'normal', first: false, strict: true }, true), 9);
  });

  it('is quoted with the set and release date', () => {
    const q = tcgplayerQuote({ groupId: 1, name: 'SWSH11: Lost Origin Trainer Gallery', publishedOn: '2022-09-09T00:00:00Z' }, product(1, 'Lapras - 131/165'), prices, { variant: 'Reverse Holo' });
    assert.deepEqual({ name: q.name, set: q.set, released: q.released, usd: q.usd, url: q.url }, { name: 'Lapras', set: 'Lost Origin Trainer Gallery', released: '2022-09-09', usd: 3, url: 'https://www.tcgplayer.com/product/1' });
  });
});
