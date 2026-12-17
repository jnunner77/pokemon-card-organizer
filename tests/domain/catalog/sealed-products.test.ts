import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type IndexedSet, isSealedProduct, MAX_SEALED_PER_SET, sealedItemsOf, sealedMarketUsd, sealedProducts, sealedSet, sealedSets, sealedTypeOf, searchAllSealed } from '#domain/catalog/sealed-products.ts';
import type { TcgProduct } from '#domain/catalog/tcgplayer.ts';

const product = (productId: number, name: string, number?: string, over: Partial<TcgProduct> = {}): TcgProduct => ({
  productId,
  groupId: 1,
  name,
  ...(number ? { extendedData: [{ name: 'Number', value: number }] } : {}),
  ...over,
});

describe('which TCGplayer products are sealed', () => {
  it('are the ones without a card number, except code cards', () => {
    assert.equal(isSealedProduct(product(1, 'Surging Sparks Booster Box')), true);
    assert.equal(isSealedProduct(product(2, 'Pikachu - 025/165', '025/165')), false);
    assert.equal(isSealedProduct(product(3, 'Code Card - Surging Sparks Booster Pack')), false);
  });
});

describe('the kind of sealed product a name says', () => {
  it('reads each kind', () => {
    const kinds: [string, string][] = [
      ['Surging Sparks Elite Trainer Box', 'etb'],
      ['Scarlet & Violet ETB', 'etb'],
      ['Surging Sparks Booster Bundle', 'other'],
      ['Surging Sparks Booster Box', 'booster-box'],
      ['Booster Display Box', 'booster-box'],
      ['Stellar Crown Booster Box (Japanese)', 'booster-box'],
      ['Poke Ball Tin', 'tin'],
      ['Mini Tin: Pikachu', 'tin'],
      ['Surging Sparks Booster Pack', 'pack'],
      ['Sleeved Booster Pack', 'pack'],
      ['2-Pack Blister', 'pack'],
      ['Pikachu ex Collection', 'collection-box'],
      ['Premium Box', 'collection-box'],
      ['Mystery Item', 'other'],
    ];
    for (const [name, kind] of kinds) assert.equal(sealedTypeOf(name), kind, name);
  });
});

describe("a sealed product's market price", () => {
  it('prefers the Normal printing, else the first with a price, rounded to cents', () => {
    const prices = [
      { productId: 1, subTypeName: 'Holofoil', marketPrice: 9 },
      { productId: 1, subTypeName: 'Normal', marketPrice: 120.456 },
      { productId: 2, subTypeName: 'Holofoil', marketPrice: 8.5 },
      { productId: 3, subTypeName: 'Normal', marketPrice: 0 },
      { productId: 4, subTypeName: 'Normal', marketPrice: null },
    ];
    assert.equal(sealedMarketUsd(prices, 1), 120.46);
    assert.equal(sealedMarketUsd(prices, 2), 8.5);
    assert.equal(sealedMarketUsd(prices, 3), null);
    assert.equal(sealedMarketUsd(prices, 4), null);
    assert.equal(sealedMarketUsd(prices, 5), null);
  });
});

describe('sets to pick a sealed product from', () => {
  it('strips the series prefix, reads the date and lists newest first', () => {
    assert.deepEqual(sealedSet({ groupId: 7, name: 'SV08: Surging Sparks', abbreviation: 'SSP', publishedOn: '2024-11-08T00:00:00' }), {
      id: 7,
      name: 'SV08: Surging Sparks',
      set: 'Surging Sparks',
      code: 'SSP',
      released: '2024-11-08',
    });
    const sets = sealedSets([
      { groupId: 1, name: 'Base Set', publishedOn: '1999-01-09T00:00:00' },
      { groupId: 2, name: 'B Set', publishedOn: '2024-01-01T00:00:00' },
      { groupId: 3, name: 'A Set', publishedOn: '2024-01-01T00:00:00' },
    ]);
    assert.deepEqual(sets.map((s) => s.id), [3, 2, 1]);
    assert.equal(sets[2]?.code, null);
  });
});

describe('searching a set for sealed products', () => {
  const contents = {
    products: [
      product(1, 'Surging Sparks Elite Trainer Box'),
      product(2, 'Surging Sparks Booster Box', undefined, { imageUrl: 'https://img/2.jpg', url: 'https://www.tcgplayer.com/x' }),
      product(3, 'Pikachu ex - 057/191', '057/191'),
      product(4, 'Code Card - Surging Sparks Booster Pack'),
      product(5, 'Pokémon Center Elite Trainer Box'),
    ],
    prices: [{ productId: 2, subTypeName: 'Normal', marketPrice: 150 }],
  };

  it('lists only sealed products, sorted by name, with type, price, picture and page', () => {
    const { products, more } = sealedProducts(contents, '');
    assert.equal(more, false);
    assert.deepEqual(products.map((p) => p.productId), [5, 2, 1]);
    const box = products.find((p) => p.productId === 2);
    assert.deepEqual(box, { productId: 2, name: 'Surging Sparks Booster Box', type: 'booster-box', usd: 150, imageUrl: 'https://img/2.jpg', url: 'https://www.tcgplayer.com/x' });
    const etb = products.find((p) => p.productId === 1);
    assert.deepEqual(etb, {
      productId: 1,
      name: 'Surging Sparks Elite Trainer Box',
      type: 'etb',
      usd: null,
      imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/1_in_200x200.jpg',
      url: 'https://www.tcgplayer.com/product/1',
    });
  });

  it('needs every word of the query, in any order, ignoring accents and case', () => {
    assert.deepEqual(sealedProducts(contents, 'box SPARKS').products.map((p) => p.productId).sort(), [1, 2]);
    assert.deepEqual(sealedProducts(contents, 'pokemon center').products.map((p) => p.productId), [5]);
    assert.deepEqual(sealedProducts(contents, 'Pokémon CENTER').products.map((p) => p.productId), [5]);
    assert.deepEqual(sealedProducts(contents, 'charizard').products, []);
  });

  it('narrows by Japanese text too, folding it the same way on both sides', () => {
    const ja = {
      products: [product(21, '拡張パック スカーレットex'), product(22, 'ポケモンカード ハイクラスパック'), product(23, 'Booster Box')],
      prices: [],
    };
    assert.deepEqual(sealedProducts(ja, '拡張パック').products.map((p) => p.productId), [21]);
    assert.deepEqual(sealedProducts(ja, 'ハイクラス パック').products.map((p) => p.productId), [22]);
    // The dakuten splits off and is stripped on both sides, so パック and ハック agree.
    assert.deepEqual(sealedProducts(ja, 'ハック').products.map((p) => p.productId).sort(), [21, 22]);
    assert.deepEqual(sealedProducts(ja, 'ポケモン').products.map((p) => p.productId), [22]);
    assert.deepEqual(sealedProducts(ja, '存在しない').products, []);
  });

  it('cuts a long list and says there is more', () => {
    const many = { products: Array.from({ length: 5 }, (_, i) => product(10 + i, `Box ${i}`)), prices: [] };
    const r = sealedProducts(many, '', 3);
    assert.equal(r.products.length, 3);
    assert.equal(r.more, true);
  });
});

const indexed = (groupId: number, name: string, released: string | null, code: string | null = null): IndexedSet => ({ groupId, name, fullName: `X: ${name}`, code, released, modifiedOn: 'm', fetchedAt: 'f' });

describe('the sealed products the index keeps', () => {
  it('are the sealed ones only, capped per set', () => {
    const items = sealedItemsOf([product(1, 'Booster Box'), product(2, 'Pikachu - 025/165', '025/165'), product(3, 'Code Card - Booster Pack'), product(4, 'Tin')]);
    assert.deepEqual(items, [{ productId: 1, name: 'Booster Box' }, { productId: 4, name: 'Tin' }]);
    const many = Array.from({ length: MAX_SEALED_PER_SET + 5 }, (_, i) => product(i + 1, `Box ${i}`));
    assert.equal(sealedItemsOf(many).length, MAX_SEALED_PER_SET);
  });
});

describe('searching every indexed set for sealed products', () => {
  const sets = [
    { set: indexed(1, 'Chaos Rising', '2026-05-22', 'CRI'), items: [{ productId: 10, name: 'Greninja ex Box' }, { productId: 11, name: 'Booster Box' }] },
    { set: indexed(2, 'Surging Sparks', '2024-11-08', 'SSP'), items: [{ productId: 20, name: 'Booster Box' }, { productId: 21, name: 'Greninja Tin' }] },
    { set: indexed(3, 'Old One', null), items: [{ productId: 30, name: 'Booster Box' }] },
  ];

  it('finds a product in one of the sets', () => {
    const r = searchAllSealed(sets, 'greninja');
    assert.deepEqual(r.products.map((p) => p.productId), [10, 21]);
    assert.equal(r.more, false);
  });

  it("matches words of the set's name too, in any order, ignoring accents and punctuation", () => {
    assert.deepEqual(searchAllSealed(sets, 'surging sparks booster box').products.map((p) => p.productId), [20]);
    assert.deepEqual(searchAllSealed(sets, 'BOX, Sûrging').products.map((p) => p.productId), [20]);
    assert.deepEqual(searchAllSealed(sets, 'ssp tin').products.map((p) => p.productId), [21]);
    assert.deepEqual(searchAllSealed(sets, 'greninja pikachu').products, []);
  });

  it('lists the newest set first, undated last, then by name', () => {
    assert.deepEqual(searchAllSealed(sets, 'box').products.map((p) => p.productId), [11, 10, 20, 30]);
  });

  it('limits the answer and says there is more', () => {
    const r = searchAllSealed(sets, 'box', 2);
    assert.equal(r.products.length, 2);
    assert.equal(r.more, true);
  });

  it('finds nothing for a blank query', () => {
    assert.deepEqual(searchAllSealed(sets, '  ,'), { products: [], more: false });
  });

  it('carries the set, no price and the derived picture and link', () => {
    const [p] = searchAllSealed(sets, 'greninja').products;
    assert.deepEqual(p?.set, { id: 1, name: 'X: Chaos Rising', set: 'Chaos Rising', code: 'CRI', released: '2026-05-22' });
    assert.equal(p?.usd, null);
    assert.equal(p?.type, 'collection-box');
    assert.match(p?.imageUrl ?? '', /10/);
    assert.match(p?.url ?? '', /10/);
  });
});
