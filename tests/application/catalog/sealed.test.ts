import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RefreshSealedIndex } from '#application/catalog/refresh-sealed-index.ts';
import { SearchAllSealedProducts } from '#application/catalog/search-all-sealed-products.ts';
import { SourceUnavailable } from '#application/catalog/ports.ts';
import { MemoryTcgplayerCatalog } from '#infrastructure/memory/catalog.ts';
import { ListSealedSets } from '#application/catalog/list-sealed-sets.ts';
import { SearchSealedProducts } from '#application/catalog/search-sealed-products.ts';
import type { TcgGroup, TcgGroupContents } from '#domain/catalog/tcgplayer.ts';
import { NOW, setUp } from './fixtures.ts';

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

describe("searching every set's sealed products", () => {
  const GROUPS: TcgGroup[] = [...EN_GROUPS, { groupId: 5, name: 'ME1: Chaos Rising', abbreviation: 'CRI', publishedOn: '2026-05-22T00:00:00', modifiedOn: 'm' }];
  const CONTENTS = new Map<number, TcgGroupContents>([
    ...EN,
    [5, { products: [{ productId: 50, groupId: 5, name: 'Greninja ex Box' }, { productId: 51, groupId: 5, name: 'Pikachu - 1/2', extendedData: [{ name: 'Number', value: '1/2' }] }], prices: [] }],
  ]);
  const en = () => setUp({ tcgplayer: { groups: GROUPS, contents: CONTENTS }, japanese: { groups: JA_GROUPS, contents: JA } });
  type T = ReturnType<typeof en>;
  const refresher = (t: T, language: 'en' | 'ja' = 'en') => new RefreshSealedIndex({ ...t.deps, language });
  const ids = async (t: T, query: string, language: 'en' | 'ja' = 'en') => {
    const r = await new SearchAllSealedProducts(t.deps).execute({ language, query });
    assert.ok(r.ok);
    return r.value.products.map((p) => p.productId);
  };

  it('builds the index from every set, then finds a product whatever set it is in', async () => {
    const t = en();
    assert.deepEqual(await refresher(t).execute(), { fetched: 3, dropped: 0, failed: false });
    assert.deepEqual(await ids(t, 'greninja'), [50]);
    assert.deepEqual(await ids(t, 'elite trainer'), [2]);
    const r = await new SearchAllSealedProducts(t.deps).execute({ language: 'en', query: 'box' });
    assert.ok(r.ok);
    assert.deepEqual(r.value.indexed, { ready: true, done: 3, total: 3 });
    assert.equal(r.value.products[0]?.set.set, 'Chaos Rising');
    assert.equal(t.sealedEn.store.saved?.completedAt, NOW.toISOString());
    assert.equal(t.sealedEn.index.itemCount(), 3);
  });

  it('searches the language asked for only', async () => {
    const t = en();
    await refresher(t).execute();
    await refresher(t, 'ja').execute();
    assert.deepEqual(await ids(t, 'stellar', 'ja'), [9]);
    assert.deepEqual(await ids(t, 'stellar', 'en'), []);
    assert.deepEqual(await ids(t, 'greninja', 'ja'), []);
  });

  it('finds nothing and says it is not ready before the first build, and is off without a catalog', async () => {
    const t = en();
    const r = await new SearchAllSealedProducts(t.deps).execute({ language: 'en', query: 'box' });
    assert.deepEqual(r, { ok: true, value: { products: [], more: false, indexed: { ready: false, done: 0, total: 0 } } });
    assert.deepEqual(await new SearchAllSealedProducts(setUp().deps).execute({ language: 'en', query: 'box' }), { ok: false, error: { code: 'SEALED_SEARCH_OFF' } });
  });

  it('downloads only changed sets afterwards, drops removed ones and re-downloads changed ones', async () => {
    const t = en();
    await refresher(t).execute();
    const before = t.tcgplayer?.productLists;
    assert.deepEqual(await refresher(t).execute(), { fetched: 0, dropped: 0, failed: false });
    assert.equal(t.tcgplayer?.productLists, before);
    const changed = new MemoryTcgplayerCatalog(GROUPS.map((g) => (g.groupId === 5 ? { ...g, modifiedOn: 'm2' } : g)).filter((g) => g.groupId !== 1), CONTENTS);
    const r = new RefreshSealedIndex({ ...t.deps, sealedIndexes: { ...t.deps.sealedIndexes, en: { ...t.sealedEn, tcgplayer: changed } }, language: 'en' });
    assert.deepEqual(await r.execute(), { fetched: 1, dropped: 1, failed: false });
    assert.deepEqual(changed.productsAsked, [5]);
    assert.deepEqual(t.sealedEn.index.sets().map((s) => s.groupId).sort((a, b) => a - b), [5, 23821]);
    assert.deepEqual(t.scheduler.waiting.at(-1), Date.parse('2026-10-03T21:00:00Z') - NOW.getTime());
  });

  it('fails the run after three sets in a row fail, keeping what is stored, and tries again in an hour', async () => {
    const t = en();
    await refresher(t).execute();
    const old = t.sealedEn.index.data();
    const groups = [11, 12, 13, 14].map((id) => ({ groupId: id, name: `S${id}`, modifiedOn: 'm' }));
    const down = new MemoryTcgplayerCatalog([...GROUPS, ...groups], CONTENTS);
    down.products = async () => {
      throw new SourceUnavailable('tcgcsv.com kept failing');
    };
    const r = new RefreshSealedIndex({ ...t.deps, sealedIndexes: { ...t.deps.sealedIndexes, en: { ...t.sealedEn, tcgplayer: down } }, language: 'en' });
    assert.equal((await r.execute()).failed, true);
    assert.deepEqual(t.sealedEn.index.data(), old);
    assert.deepEqual(t.scheduler.waiting.at(-1), RefreshSealedIndex.retryAfterMs);
  });

  it('loads the saved index when it starts, and rebuilds when it is missing or damaged', async () => {
    const built = en();
    await refresher(built).execute();
    const t = en();
    await t.sealedEn.store.save(built.sealedEn.index.data());
    t.clock.at = new Date('2026-10-03T13:00:00Z');
    refresher(t).start();
    await new Promise((r) => setImmediate(r));
    assert.equal(t.sealedEn.index.itemCount(), 3);
    assert.deepEqual(t.scheduler.waiting, [Date.parse('2026-10-03T21:00:00Z') - t.clock.at.getTime()]);

    const damaged = en();
    damaged.sealedEn.store.failLoad = true;
    refresher(damaged).start();
    await new Promise((r) => setImmediate(r));
    assert.match(damaged.logged.warn.join('\n'), /couldn't read the saved index/);
    assert.deepEqual(damaged.scheduler.waiting, [RefreshSealedIndex.firstRunAfterMs]);
  });

  it('stops scheduling when told to', async () => {
    const t = en();
    const r = refresher(t);
    r.start();
    r.stop();
    await new Promise((x) => setImmediate(x));
    assert.deepEqual(t.scheduler.waiting, []);
    assert.deepEqual(await r.execute(), { fetched: 0, dropped: 0, failed: false });
  });
});
