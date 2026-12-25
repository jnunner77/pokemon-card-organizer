import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ListCardSets } from '#application/catalog/list-card-sets.ts';
import { setUp } from './fixtures.ts';

const answers = (p: string) =>
  ({
    '/sets': [
      { id: 'base1', name: 'Base Set', cardCount: { total: 102 } },
      { id: 'A1', name: 'Genetic Apex' },
      { id: 'sv03.5', name: '151', cardCount: { total: 207 } },
    ],
    '/series/tcgp': { sets: [{ id: 'A1' }] },
  })[p];

describe('the sets a scan can be narrowed to', () => {
  it("are TCGdex's, newest first, without TCG Pocket's", async () => {
    const r = await new ListCardSets(setUp({ answers }).deps).execute({ language: 'en' });
    assert.deepEqual(r.ok && r.value.sets, [
      { id: 'sv03.5', name: '151', code: null, total: 207 },
      { id: 'base1', name: 'Base Set', code: null, total: 102 },
    ]);
  });

  it("say when the card database doesn't answer", async () => {
    const t = setUp({ answers });
    t.database.down = true;
    const r = await new ListCardSets(t.deps).execute({ language: 'en' });
    assert.equal(!r.ok && r.error.code, 'CARD_DATABASE_UNAVAILABLE');
  });

  it("are the Japanese index's in Japanese, newest first", async () => {
    const t = setUp({ japanese: { groups: [], contents: new Map() } });
    const set = (groupId: number, released: string) => ({ groupId, name: `Set ${groupId}`, fullName: `Set ${groupId}`, code: 'SV', released, modifiedOn: '', fetchedAt: '' });
    t.japaneseCatalog.put(set(1, '2023-01-01'), []);
    t.japaneseCatalog.put(set(2, '2024-01-01'), []);
    const r = await new ListCardSets(t.deps).execute({ language: 'ja' });
    assert.deepEqual(r.ok && r.value.sets.map((s) => s.id), ['ja-2', 'ja-1']);
  });

  it('say when Japanese lookups are off or the index is still being built', async () => {
    const off = await new ListCardSets(setUp().deps).execute({ language: 'ja' });
    assert.equal(!off.ok && off.error.code, 'JAPANESE_LOOKUPS_OFF');
    const soon = await new ListCardSets(setUp({ japanese: { groups: [], contents: new Map() } }).deps).execute({ language: 'ja' });
    assert.equal(!soon.ok && soon.error.code, 'JAPANESE_CATALOG_NOT_READY');
  });
});
