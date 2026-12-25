import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TcgplayerProducts } from '#application/pricing/tcgplayer-products.ts';
import type { TcgplayerCatalog } from '#application/catalog/ports.ts';
import type { TcgGroup, TcgProduct } from '#domain/catalog/tcgplayer.ts';

const product = (productId: number): TcgProduct => ({ productId, name: 'Lapras', groupId: 1, extendedData: [{ name: 'Number', value: '131' }] });

function catalog(groups: readonly TcgGroup[], contents: (id: number) => readonly TcgProduct[]) {
  const asked: number[] = [];
  const c: TcgplayerCatalog = {
    reset: () => undefined,
    groupList: async () => groups,
    group: async (id) => {
      asked.push(id);
      return { products: contents(id), prices: [] };
    },
    products: async () => [],
  };
  return { asked, products: new TcgplayerProducts(c) };
}

const card = { name: 'Lapras', number: '131', set: '151' };
const sets = (...ids: number[]) => ids.map((groupId) => ({ groupId, name: '151' }));

describe("asking TCGplayer's catalog about a card", () => {
  it('skips a set name that names too many sets', async () => {
    const t = catalog(sets(1, 2, 3, 4, 5), () => [product(1)]);
    assert.equal(await t.products.quote(card), null);
    assert.deepEqual(t.asked, []);
  });

  it('is none when two sets have it', async () => {
    const t = catalog(sets(1, 2), (id) => [product(id)]);
    assert.equal(await t.products.quote(card), null);
    assert.deepEqual(t.asked, [1, 2]);
  });

  it('quotes the one set that has it', async () => {
    const t = catalog(sets(1, 2), (id) => (id === 2 ? [product(7)] : []));
    assert.equal((await t.products.quote(card))?.productId, '7');
  });
});
