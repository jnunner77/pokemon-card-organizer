import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ListSealedSets } from '#application/catalog/list-sealed-sets.ts';
import { SearchSealedProducts } from '#application/catalog/search-sealed-products.ts';
import type { TcgGroup, TcgGroupContents } from '#domain/catalog/tcgplayer.ts';
import { setUp } from './fixtures.ts';

const EN_GROUPS: TcgGroup[] = [
  { groupId: 23821, name: 'SV08: Surging Sparks', abbreviation: 'SSP', publishedOn: '2024-11-08T00:00:00', modifiedOn: 'm' },
  { groupId: 1, name: 'Base Set', publishedOn: '1999-01-09T00:00:00', modifiedOn: 'm' },
];
const EN = new Map<number, TcgGroupContents>([
  [
    23821,
    {
      products: [
        { productId: 1, groupId: 23821, name: 'Surging Sparks Booster Box' },
        { productId: 2, groupId: 23821, name: 'Surging Sparks Elite Trainer Box' },
        { productId: 3, groupId: 23821, name: 'Pikachu ex - 057/191', extendedData: [{ name: 'Number', value: '057/191' }] },
      ],
      prices: [{ productId: 1, subTypeName: 'Normal', marketPrice: 150 }],
    },
  ],
]);
const JA_GROUPS: TcgGroup[] = [{ groupId: 90, name: 'SV7: Stellar Miracle', abbreviation: 'SV7', publishedOn: '2024-09-13T00:00:00', modifiedOn: 'm' }];
const JA = new Map<number, TcgGroupContents>([[90, { products: [{ productId: 9, groupId: 90, name: 'Stellar Miracle Booster Box' }], prices: [] }]]);

const both = () => setUp({ tcgplayer: { groups: EN_GROUPS, contents: EN }, japanese: { groups: JA_GROUPS, contents: JA } });

describe('listing the sets sealed products are in', () => {
  it('lists the English or the Japanese catalog, newest first, asking again first', async () => {
    const t = both();
    const list = new ListSealedSets(t.deps);
    const en = await list.execute({ language: 'en' });
    assert.ok(en.ok);
    assert.deepEqual(en.value.sets.map((s) => [s.id, s.set]), [[23821, 'Surging Sparks'], [1, 'Base Set']]);
    const ja = await list.execute({ language: 'ja' });
    assert.ok(ja.ok);
    assert.deepEqual(ja.value.sets.map((s) => s.id), [90]);
    assert.equal(t.tcgplayer?.resets, 1);
    assert.equal(t.japaneseTcgplayer?.resets, 1);
  });

  it("says so when the catalog isn't used on this server, or doesn't answer", async () => {
    assert.deepEqual(await new ListSealedSets(setUp({ japanese: { groups: JA_GROUPS, contents: JA } }).deps).execute({ language: 'en' }), { ok: false, error: { code: 'SEALED_SEARCH_OFF' } });
    assert.deepEqual(await new ListSealedSets(setUp({ tcgplayer: { groups: EN_GROUPS, contents: EN } }).deps).execute({ language: 'ja' }), { ok: false, error: { code: 'SEALED_SEARCH_OFF' } });
    const t = both();
    if (t.tcgplayer) t.tcgplayer.down = true;
    assert.deepEqual(await new ListSealedSets(t.deps).execute({ language: 'en' }), { ok: false, error: { code: 'TCGPLAYER_UNAVAILABLE', message: 'tcgcsv.com answered 503' } });
  });
});

describe("searching a set's sealed products", () => {
  it('lists only sealed products with their type and price, narrowed by name', async () => {
    const search = new SearchSealedProducts(both().deps);
    const all = await search.execute({ language: 'en', setId: 23821, query: '' });
    assert.ok(all.ok);
    assert.equal(all.value.set.set, 'Surging Sparks');
    assert.deepEqual(all.value.products.map((p) => [p.productId, p.type, p.usd]), [[1, 'booster-box', 150], [2, 'etb', null]]);
    const narrowed = await search.execute({ language: 'en', setId: 23821, query: 'elite' });
    assert.ok(narrowed.ok);
    assert.deepEqual(narrowed.value.products.map((p) => p.productId), [2]);
  });

  it('asks the Japanese catalog for Japanese, and refuses a set it does not have', async () => {
    const t = both();
    const search = new SearchSealedProducts(t.deps);
    const ja = await search.execute({ language: 'ja', setId: 90, query: '' });
    assert.ok(ja.ok);
    assert.deepEqual(ja.value.products.map((p) => p.productId), [9]);
    // The English set isn't in the Japanese catalog, nor the reverse.
    assert.deepEqual(await search.execute({ language: 'ja', setId: 23821, query: '' }), { ok: false, error: { code: 'NO_SUCH_SET' } });
    assert.deepEqual(await search.execute({ language: 'en', setId: 90, query: '' }), { ok: false, error: { code: 'NO_SUCH_SET' } });
  });

  it('says so when the catalog is off or down', async () => {
    assert.deepEqual(await new SearchSealedProducts(setUp().deps).execute({ language: 'en', setId: 1, query: '' }), { ok: false, error: { code: 'SEALED_SEARCH_OFF' } });
    const t = both();
    if (t.japaneseTcgplayer) t.japaneseTcgplayer.down = true;
    const r = await new SearchSealedProducts(t.deps).execute({ language: 'ja', setId: 90, query: '' });
    assert.deepEqual(r, { ok: false, error: { code: 'TCGPLAYER_UNAVAILABLE', message: 'tcgcsv.com answered 503' } });
  });
});
