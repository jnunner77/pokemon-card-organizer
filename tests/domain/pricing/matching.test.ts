import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { catalogMismatch, chooseMatch, detailsFromProduct, languageOf, otherBall, otherPrinting, searchQuery, variantFromProduct } from '#domain/pricing/matching.ts';
import type { Candidate } from '#domain/pricing/products.ts';

const product = (id: string, over: Partial<Candidate> = {}): Candidate => ({ source: 'pricecharting', id, url: '', title: 'Lapras', set: 'Pokemon Scarlet & Violet 151', number: '131', usd: 1, thumb: null, ...over });
const lapras = { name: 'Lapras', set: 'Scarlet & Violet 151', number: '131/165' };

describe('choosing the card among a price site\'s products', () => {
  it('links the one product with the number, name and set', () => {
    const r = chooseMatch(lapras, [product('1'), product('2', { set: 'Pokemon Base Set' }), product('3', { number: '5' })]);
    assert.equal(r.match?.id, '1');
    assert.equal(r.candidates[0]?.id, '1');
  });

  it('forgives a typo in a long name, but not a different name', () => {
    const card = { name: 'Mega Eelktross', set: 'Pitch Black', number: '24' };
    assert.equal(chooseMatch(card, [product('1', { title: 'Mega Eelektross', set: 'Pokemon Pitch Black', number: '024' })]).match?.id, '1');
    assert.equal(chooseMatch({ ...card, name: 'Pikachu' }, [product('1', { set: 'Pokemon Pitch Black', number: '024' })]).match, null);
  });

  it('matches a promo to a promo set, whatever set it shipped with', () => {
    const card = { name: 'Lapras', set: 'Crown Zenith', number: 'SWSH298' };
    assert.equal(chooseMatch(card, [product('1', { set: 'Pokemon Promo', number: 'SWSH298' })]).match?.id, '1');
  });

  it('keeps printings and ball patterns apart', () => {
    const all = [product('h', { title: 'Lapras [Reverse Holo]' }), product('p'), product('b', { title: 'Lapras [Master Ball]' })];
    assert.equal(chooseMatch(lapras, all).match?.id, 'p');
    assert.equal(chooseMatch({ ...lapras, variant: 'Reverse Holo' }, all).match?.id, 'h');
    assert.equal(chooseMatch({ ...lapras, variant: 'Master Ball' }, all).match?.id, 'b');
    assert.equal(otherPrinting('Holo', 'Lapras [Reverse Holo]'), true);
    assert.equal(otherPrinting('Reverse Holo', 'Lapras'), true);
    assert.equal(otherBall('Poké Ball', 'Lapras [Master Ball]'), true);
    assert.equal(otherBall('Poke Ball', 'Lapras [Ball]'), false);
  });

  it('gives a Japanese card only Japanese products, and others never', () => {
    const all = [product('e'), product('j', { set: 'Pokemon Japanese Scarlet & Violet 151' })];
    assert.equal(chooseMatch(lapras, all).match?.id, 'e');
    assert.equal(chooseMatch({ ...lapras, language: 'Japanese' }, all).match?.id, 'j');
    assert.deepEqual([languageOf(''), languageOf('jp'), languageOf('French')], ['english', 'japanese', 'other']);
  });

  it('leaves two certain products to the person', () => {
    const r = chooseMatch(lapras, [product('1'), product('2')]);
    assert.equal(r.match, null);
    assert.equal(r.candidates.length, 2);
  });

  it('matches without a stamp that every copy has, unless a product names it', () => {
    const card = { ...lapras, variant: '30th Anniversary' };
    assert.equal(chooseMatch(card, [product('1')], ['30th-anniversary']).match?.id, '1');
    assert.equal(chooseMatch(card, [product('1'), product('2', { title: 'Lapras [30th Anniversary]' })], ['30th-anniversary']).match?.id, '2');
    assert.equal(chooseMatch(card, [product('1')]).match, null);
  });
});

describe('the card databases\' prices against PriceCharting\'s product', () => {
  const card = { name: 'Lapras', set: '30th Celebration' };
  it('are another card\'s from another set, unless the parent set agrees', () => {
    const pc = { title: 'Lapras', set: 'Pokemon 30th Celebration' };
    assert.equal(catalogMismatch(card, pc, '30th Celebration'), null);
    assert.match(catalogMismatch(card, pc, 'Paldea Evolved') ?? '', /from Paldea Evolved, PriceCharting's product from 30th Celebration/);
    assert.equal(catalogMismatch(card, pc, '30th Classic Collection', '30th Celebration'), null);
    assert.equal(catalogMismatch(card, null, 'Paldea Evolved'), null);
  });

  it('aren\'t for a variant the card isn\'t priced for', () => {
    assert.match(catalogMismatch(card, { title: 'Lapras [Master Ball]', set: '' }, '30th Celebration') ?? '', /Master Ball variant/);
  });
});

describe('what a product says about the card', () => {
  it('builds the search query', () => {
    assert.equal(searchQuery({ name: 'Charizard V Star', number: '018' }), 'Charizard VSTAR 18');
    assert.equal(searchQuery({ name: 'Lapras', number: '131/165', language: 'ja' }), 'Lapras 131 Japanese');
  });

  it('fills blank details, and takes the set when the person chose a product of another', () => {
    const info = { set: 'Base Set', released: '1999-01-09', rarity: 'Rare Holo' };
    assert.deepEqual(detailsFromProduct({}, info, false).patch, { set: 'Base Set', released: '1999-01-09', rarity: 'Holo Rare' });
    assert.deepEqual(detailsFromProduct({ set: 'Jungle', released: 'x', rarity: 'x' }, info, false).filled, []);
    assert.deepEqual(detailsFromProduct({ set: 'Jungle', released: 'x', rarity: 'x' }, info, true).patch, { set: 'Base Set' });
  });

  it('names the variant in a chosen product\'s title', () => {
    assert.equal(variantFromProduct({}, 'Rayquaza [Ball]'), 'Ball');
    assert.equal(variantFromProduct({ variant: 'Reverse holo' }, 'Lapras [Reverse Holo]'), null);
    assert.equal(variantFromProduct({ variant: 'Holo' }, 'Lapras'), null);
  });
});
