import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SearchCardsInSets } from '#application/catalog/search-cards-in-sets.ts';
import { setUp } from './fixtures.ts';

const SETS = [
  { id: 'base1', name: 'Base Set', cardCount: { official: 102 } },
  { id: 'A1', name: 'Genetic Apex', cardCount: { official: 226 } },
  { id: 'sv03.5', name: '151', cardCount: { official: 165 } },
  { id: 'swsh11', name: 'Lost Origin', cardCount: { official: 196 } },
  { id: 'swsh11tg', name: 'Lost Origin Trainer Gallery', cardCount: { official: 30 } },
];
const ANSWERS: Record<string, unknown> = {
  '/sets': SETS,
  '/series/tcgp': { sets: [{ id: 'A1' }] },
  '/sets/sv03.5': { ...SETS[2], abbreviation: { official: 'MEW' }, cards: [{ id: 'sv03.5-199', localId: '199', name: 'Charizard ex' }] },
  '/sets/swsh11': { ...SETS[3], cards: [{ id: 'swsh11-011', localId: '011', name: 'Charizard' }] },
  '/sets/swsh11tg': { ...SETS[4], cards: [{ id: 'swsh11tg-TG03', localId: 'TG03', name: 'Charizard' }] },
};
const answers = (p: string) => ANSWERS[p];

const search = async (query: string, sets: readonly string[], t = setUp({ answers })) => {
  const r = await new SearchCardsInSets(t.deps).execute({ query, language: 'en', sets });
  assert.ok(r.ok);
  return r.value.hits.map((h) => h.id);
};

describe('searching cards in chosen sets', () => {
  it('looks only in the chosen sets and their sub-sets, with no card search of the database', async () => {
    const t = setUp({ answers });
    assert.deepEqual(await search('charizard', ['swsh11'], t), ['swsh11-011', 'swsh11tg-TG03']);
    assert.deepEqual(await search('MEW 199/165', ['sv03.5'], t), ['sv03.5-199']);
    assert.ok(t.database.asked.every((p) => !p.startsWith('/cards?')), t.database.asked.join(' '));
    assert.ok(!t.database.asked.includes('/sets/base1'));
  });

  it('finds nothing for unknown or Pocket ids, never searching everything', async () => {
    const t = setUp({ answers });
    assert.deepEqual(await search('charizard', ['nope', 'A1', 'ja-1'], t), []);
    assert.deepEqual(t.database.asked.filter((p) => p.startsWith('/sets/') || p.startsWith('/cards')), []);
  });

  it("says when the card database doesn't answer", async () => {
    const t = setUp({ answers });
    t.database.down = true;
    const r = await new SearchCardsInSets(t.deps).execute({ query: 'charizard', language: 'en', sets: ['swsh11'] });
    assert.equal(!r.ok && r.error.code, 'CARD_DATABASE_UNAVAILABLE');
  });

  it('searches the chosen Japanese sets only', async () => {
    const t = setUp({ japanese: { groups: [], contents: new Map() } });
    const set = (groupId: number, name: string, code: string) => ({ groupId, name, fullName: name, code, released: '2024-01-01', modifiedOn: '', fetchedAt: '' });
    const pikachu = (productId: number) => [{ productId, name: 'Pikachu', variant: '', number: '025/165', rarity: null }];
    t.japaneseCatalog.put(set(1, 'Pokemon Card 151', 'SV2a'), pikachu(10));
    t.japaneseCatalog.put(set(2, 'Other', 'SV3'), pikachu(20));
    const run = async (sets: string[]) => {
      const r = await new SearchCardsInSets(t.deps).execute({ query: 'pikachu', language: 'ja', sets });
      assert.ok(r.ok);
      return r.value.hits.map((h) => h.id);
    };
    assert.deepEqual(await run(['ja-2']), ['ja-2-20']);
    assert.deepEqual(await run(['ja-1', 'ja-1']), ['ja-1-10']);
    assert.deepEqual(await run(['ja-9', 'sv03.5']), []);
  });

  it('says when Japanese lookups are off or the index is still being built', async () => {
    const off = await new SearchCardsInSets(setUp().deps).execute({ query: 'x', language: 'ja', sets: ['ja-1'] });
    assert.equal(!off.ok && off.error.code, 'JAPANESE_LOOKUPS_OFF');
    const soon = await new SearchCardsInSets(setUp({ japanese: { groups: [], contents: new Map() } }).deps).execute({ query: 'x', language: 'ja', sets: ['ja-1'] });
    assert.equal(!soon.ok && soon.error.code, 'JAPANESE_CATALOG_NOT_READY');
  });
});
