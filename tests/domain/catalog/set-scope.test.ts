import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { JapaneseSet } from '#domain/catalog/japanese.ts';
import { setChoices } from '#domain/catalog/master-sets.ts';
import { japaneseGroupIds, japaneseSetOptions, scopedHits, scopeSetIds } from '#domain/catalog/set-scope.ts';
import type { TcgdexSet } from '#domain/catalog/tcgdex.ts';

const card = (set: string, localId: string, name: string) => ({ id: `${set}-${localId}`, localId, name });
const set = (id: string, name: string, official: number, code: string | null, cards: readonly (readonly [string, string])[]): TcgdexSet => ({
  id,
  name,
  cardCount: { official },
  ...(code ? { abbreviation: { official: code } } : {}),
  cards: cards.map(([n, c]) => card(id, n, c)),
});
const MEW = set('sv03.5', '151', 165, 'MEW', [
  ['025', 'Pikachu'],
  ['151', 'Mew'],
  ['199', 'Charizard ex'],
]);
const OBF = set('sv03', 'Obsidian Flames', 197, 'OBF', [
  ['025', 'Charmander'],
  ['199', 'Charizard ex'],
  ['200', 'Charizard'],
]);
const SETS = [OBF, MEW];
const run = (query: string, found: readonly TcgdexSet[] = [MEW]) => scopedHits(found, query, SETS).hits.map((h) => h.id);

describe('searching only the chosen sets', () => {
  it('finds a card by its code and number, its number alone, or its name', () => {
    assert.deepEqual(run('MEW 199/165'), ['sv03.5-199']);
    assert.deepEqual(run('199/165'), ['sv03.5-199']);
    assert.deepEqual(run('charizard'), ['sv03.5-199']);
    assert.deepEqual(run('pokemon pikachu holo'), ['sv03.5-025']);
  });

  it("finds nothing for another set size, another set's code, or printing words alone", () => {
    assert.deepEqual(run('025/198'), []);
    assert.deepEqual(run('OBF 025'), []);
    assert.deepEqual(run('holo'), []);
    assert.deepEqual(run('   '), []);
  });

  it("keeps the only word, even when it is a set's code, and leaves a set id out", () => {
    assert.deepEqual(run('MEW'), ['sv03.5-151']);
    assert.deepEqual(run('sv3.5 025'), ['sv03.5-025']);
  });

  it('searches several sets in order, exact names first', () => {
    assert.deepEqual(run('charizard', [OBF, MEW]), ['sv03-200', 'sv03-199', 'sv03.5-199']);
    assert.deepEqual(run('charizard ex', [OBF, MEW]), ['sv03-199', 'sv03.5-199']);
  });

  it('caps what it returns and says there is more', () => {
    const big = set('big', 'Big', 60, null, Array.from({ length: 60 }, (_, i) => [String(i + 1), 'Pikachu'] as const));
    const r = scopedHits([big], 'pikachu', [big]);
    assert.equal(r.hits.length, 48);
    assert.equal(r.more, true);
    const half = (id: string) => set(id, id, 30, null, Array.from({ length: 30 }, (_, i) => [String(i + 1), 'Pikachu'] as const));
    assert.equal(scopedHits([half('a'), half('b')], 'pikachu', []).more, true);
    assert.equal(scopedHits([half('a')], 'pikachu', []).more, false);
  });
});

describe('the sets to read for the chosen ids', () => {
  const choices = setChoices(
    [
      { id: 'swsh11', name: 'Lost Origin' },
      { id: 'swsh11tg', name: 'Lost Origin Trainer Gallery' },
      { id: 'sv03.5', name: '151' },
      { id: 'A1', name: 'Genetic Apex' },
    ],
    new Set(['A1']),
  );

  it('are the known ones with their sub-sets, once each', () => {
    assert.deepEqual(scopeSetIds(['swsh11', 'sv03.5', 'swsh11tg'], choices), ['swsh11', 'swsh11tg', 'sv03.5']);
  });

  it('leave out ids that are unknown, Japanese or TCG Pocket', () => {
    assert.deepEqual(scopeSetIds(['nope', 'ja-23599', 'A1'], choices), []);
  });
});

describe('Japanese sets', () => {
  const ja = (groupId: number, name: string, released: string | null, code: string | null): JapaneseSet => ({ groupId, name, fullName: name, code, released, modifiedOn: '', fetchedAt: '' });

  it('are chosen by ids "ja-<group>", any other id naming none', () => {
    assert.deepEqual(japaneseGroupIds(['ja-23599', 'sv03.5', 'ja-', 'ja-1-2', 'ja-7']), [23599, 7]);
  });

  it('are offered newest first', () => {
    assert.deepEqual(japaneseSetOptions([ja(1, 'Old', '2023-01-01', null), ja(2, 'New', '2024-01-01', 'SV5'), ja(3, 'Undated', null, null)]), [
      { id: 'ja-2', name: 'New', code: 'SV5', total: null },
      { id: 'ja-1', name: 'Old', code: null, total: null },
      { id: 'ja-3', name: 'Undated', code: null, total: null },
    ]);
  });
});
