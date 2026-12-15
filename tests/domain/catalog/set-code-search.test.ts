import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_HITS, type LookupHit } from '#domain/catalog/any-card.ts';
import { codeHits, codeSets, setCodeQuery, setIdKey, withCodeHits } from '#domain/catalog/set-code-search.ts';
import type { TcgdexSet, TcgdexSetBrief } from '#domain/catalog/tcgdex.ts';

const SETS: TcgdexSetBrief[] = [
  { id: 'base1', name: 'Base Set', cardCount: { official: 102 } },
  { id: 'A1', name: 'Genetic Apex', cardCount: { official: 226 } },
  { id: 'swsh12.5', name: 'Crown Zenith', cardCount: { official: 159 } },
  { id: 'swsh12.5gg', name: 'Crown Zenith Galarian Gallery', cardCount: { official: 70 } },
  { id: 'sv07', name: 'Stellar Crown', cardCount: { official: 142 } },
];
const [BASE, A1, CRZ, CRZ_GG, SV07] = SETS as [TcgdexSetBrief, TcgdexSetBrief, TcgdexSetBrief, TcgdexSetBrief, TcgdexSetBrief];
const POCKET = new Set(['A1']);
const card = (set: string, localId: string, name: string) => ({ id: `${set}-${localId}`, localId, name });
const full = (s: TcgdexSetBrief, cards: ReturnType<typeof card>[]): TcgdexSet => ({ ...s, cards });
const query = (q: string) => {
  const r = setCodeQuery(q);
  assert.ok(r, q);
  return r;
};

describe('reading a query for a set code', () => {
  it('takes a short word beside a number as a code', () => {
    assert.deepEqual(query('SCR 141'), { codes: ['SCR'], ids: [], numbers: ['141'], words: [] });
    assert.deepEqual(query('scr 141/142').codes, ['SCR']);
    assert.deepEqual(query('SCR terapagos 170'), { codes: ['SCR'], ids: [], numbers: ['170'], words: ['terapagos'] });
  });

  it('keeps a set id in the numbers too', () => {
    assert.deepEqual(query('SV7 141'), { codes: [], ids: ['SV7'], numbers: ['SV7', '141'], words: [] });
  });

  it('is null when no set can be meant', () => {
    assert.equal(setCodeQuery('SCR'), null);
    assert.equal(setCodeQuery('charizard'), null);
    assert.equal(setCodeQuery('SCR terapagos'), null);
    assert.equal(setCodeQuery('holo 4'), null);
    assert.equal(setCodeQuery('pokemon card 4'), null);
  });

  it('takes at most two codes', () => {
    assert.deepEqual(query('abc def ghi 4'), { codes: ['ABC', 'DEF'], ids: [], numbers: ['4'], words: ['ghi'] });
    assert.deepEqual(query('base set 4').codes, ['SET']);
  });
});

describe('set ids without leading zeros', () => {
  it('drops them from the number part only', () => {
    assert.equal(setIdKey('sv07'), 'sv7');
    assert.equal(setIdKey('SV03.5'), 'sv3.5');
    assert.equal(setIdKey('swsh12.5'), 'swsh12.5');
    assert.equal(setIdKey('sv10'), 'sv10');
    assert.equal(setIdKey('base1'), 'base1');
  });
});

describe('the sets a query names', () => {
  it('uses the set a code answers with', () => {
    assert.deepEqual(codeSets(query('SCR 141'), [[SV07]], SETS, POCKET), { setIds: ['sv07'], numbers: ['141'], words: [], used: ['scr'] });
  });

  it('matches a set id with or without its leading zero, and drops it from the numbers', () => {
    for (const q of ['SV7 141', 'sv07 141']) assert.deepEqual(codeSets(query(q), [], SETS, POCKET), { setIds: ['sv07'], numbers: ['141'], words: [], used: [q.split(' ')[0]?.toLowerCase()] });
  });

  it('never picks a TCG Pocket set', () => {
    assert.equal(codeSets(query('A1 36'), [], SETS, POCKET), null);
    assert.equal(codeSets(query('GA 36'), [[A1]], SETS, POCKET), null);
  });

  it('adds sub-sets', () => {
    assert.deepEqual(codeSets(query('CRZ GG05'), [[CRZ]], SETS, POCKET)?.setIds, ['swsh12.5', 'swsh12.5gg']);
  });

  it('turns a code no set has back into a word', () => {
    assert.deepEqual(codeSets(query('mew 25'), [[]], SETS, POCKET), null);
    assert.deepEqual(codeSets(query('mew 25 SV7'), [[]], SETS, POCKET)?.words, ['mew']);
  });

  it('is null when nothing is left to pick cards by', () => {
    assert.equal(codeSets(query('SV7 holo'), [], SETS, POCKET), null);
  });
});

describe('the cards a code picks', () => {
  const sv07 = full(SV07, [card('sv07', '141', 'Payapa Berry'), card('sv07', '014', 'Pikachu'), card('sv07', '142', 'Terapagos ex')]);

  it('matches numbers with or without leading zeros', () => {
    assert.deepEqual(codeHits([sv07], ['141'], [], SETS).hits.map((h) => h.id), ['sv07-141']);
    assert.deepEqual(codeHits([full(BASE, [card('base1', '006', 'Gyarados')])], ['6'], [], SETS).hits.map((h) => h.id), ['base1-006']);
  });

  it("filters out a size that isn't the set's", () => {
    assert.equal(codeHits([sv07], ['141/142'], [], SETS).hits.length, 1);
    assert.equal(codeHits([sv07], ['141/200'], [], SETS).hits.length, 0);
  });

  it('narrows by words of the card name or set name', () => {
    assert.deepEqual(codeHits([sv07], [], ['terap'], SETS).hits.map((h) => h.id), ['sv07-142']);
    assert.equal(codeHits([sv07], [], ['stellar'], SETS).hits.length, 3);
    assert.equal(codeHits([sv07], [], ['mew'], SETS).hits.length, 0);
  });

  it('finds a gallery card', () => {
    const found = [full(CRZ, [card('swsh12.5', '5', 'X')]), full(CRZ_GG, [card('swsh12.5gg', 'GG05', 'Gallery'), card('swsh12.5gg', 'GG06', 'Other')])];
    assert.deepEqual(codeHits(found, ['GG05'], [], SETS).hits.map((h) => h.id), ['swsh12.5gg-GG05']);
  });

  it('lists sets in order and cards by number, and says when cut', () => {
    const many = full(SV07, Array.from({ length: MAX_HITS + 2 }, (_, i) => card('sv07', String(i + 1), 'A')));
    const r = codeHits([many], [], ['a'], SETS);
    assert.equal(r.hits.length, MAX_HITS);
    assert.equal(r.more, true);
    assert.deepEqual(r.hits.slice(0, 3).map((h) => h.number), ['1', '2', '3']);
    assert.deepEqual(r.hits[0], { id: 'sv07-1', name: 'A', number: '1', total: 142, set: 'Stellar Crown', thumb: null });
  });
});

describe('merging code and name results', () => {
  const hit = (id: string, name: string, number: string): LookupHit => ({ id, name, number, total: null, set: 's', thumb: null });
  const code = { hits: [hit('sv07-141', 'Payapa Berry', '141')], more: false };
  const normal = { hits: [hit('x-25', 'Mew', '25'), hit('sv07-141', 'Payapa Berry', '141')], more: false };

  it('puts name results first when one uses the code word', () => {
    assert.deepEqual(withCodeHits(code, normal, ['mew']).hits.map((h) => h.id), ['x-25', 'sv07-141']);
  });

  it('puts code results first otherwise, without duplicates', () => {
    assert.deepEqual(withCodeHits(code, { hits: [hit('y-1', 'Pikachu', '1')], more: true }, ['scr']), { hits: [code.hits[0], hit('y-1', 'Pikachu', '1')], more: true });
  });

  it('caps the list', () => {
    const lots = { hits: Array.from({ length: MAX_HITS }, (_, i) => hit(`n-${i}`, 'N', String(i))), more: false };
    const r = withCodeHits(code, lots, []);
    assert.equal(r.hits.length, MAX_HITS);
    assert.equal(r.more, true);
  });

  it('returns the name results unchanged without a code search', () => {
    assert.equal(withCodeHits(null, normal, []), normal);
    assert.deepEqual(withCodeHits(null, null, []), { hits: [], more: false });
  });
});
