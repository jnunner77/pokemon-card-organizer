import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/scansets.js is a plain browser script; load it the way the page does.
interface SetOption { id: string; name: string; code?: string | null }
interface Chosen { id: string; name: string }
const sandbox = {
  window: {} as {
    BinderScanSets: {
      MAX: number;
      match: (sets: SetOption[], text: string, chosen: Chosen[], max?: number) => SetOption[];
      add: (list: Chosen[], set: SetOption) => Chosen[];
      remove: (list: Chosen[], id: string) => Chosen[];
      saved: (raw: unknown) => { en: Chosen[]; ja: Chosen[] };
      param: (list: Chosen[]) => string;
      where: (list: Chosen[]) => string;
    };
  },
};
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/scansets.js'), 'utf8'), sandbox);
const S = sandbox.window.BinderScanSets;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const sets: SetOption[] = [
  { id: 'sv07', name: 'Stellar Crown' },
  { id: 'ja-1', name: 'Pokémon Card 151', code: 'SV2a' },
  { id: 'sv03.5', name: '151' },
];
const ids = (text: string, chosen: Chosen[] = [], max?: number) => S.match(sets, text, chosen, max).map(s => s.id);

describe('choosing sets to scan', () => {
  it('offers the newest for a blank box, and leaves out those chosen', () => {
    expect(ids('')).toEqual(['sv07', 'ja-1', 'sv03.5']);
    expect(ids('', [{ id: 'sv07', name: 'Stellar Crown' }])).toEqual(['ja-1', 'sv03.5']);
    expect(ids('', [], 1)).toEqual(['sv07']);
  });

  it('finds by every typed word of the name, id or code, ignoring case and accents', () => {
    expect(ids('stellar CROWN')).toEqual(['sv07']);
    expect(ids('pokemon sv2a')).toEqual(['ja-1']);
    expect(ids('sv07')).toEqual(['sv07']);
    expect(ids('stellar 151')).toEqual([]);
  });

  it('puts an exact name, id or code first', () => {
    expect(ids('151')).toEqual(['sv03.5', 'ja-1']);
    expect(ids('sv2a')).toEqual(['ja-1']);
  });

  it('adds each set once, at most ten, and removes them', () => {
    let list: Chosen[] = [];
    list = S.add(list, sets[0]!);
    list = S.add(list, sets[0]!);
    expect(plain(list)).toEqual([{ id: 'sv07', name: 'Stellar Crown' }]);
    for (let i = 0; i < 20; i++) list = S.add(list, { id: `s${i}`, name: `S${i}` });
    expect(list.length).toBe(S.MAX);
    expect(S.remove(list, 'sv07').length).toBe(9);
  });

  it('reads the saved choice, dropping what is not a set', () => {
    expect(plain(S.saved(null))).toEqual({ en: [], ja: [] });
    expect(plain(S.saved({ en: [{ id: 'sv07', name: 'Stellar Crown', extra: 1 }, { id: 'a b', name: 'x' }, { id: 'y' }, null, 3], ja: 'no' }))).toEqual({ en: [{ id: 'sv07', name: 'Stellar Crown' }], ja: [] });
  });

  it('writes the search address and says where it looked', () => {
    const a = { id: 'sv07', name: 'Stellar Crown' }, b = { id: 'sv03.5', name: '151' };
    expect(S.param([])).toBe('');
    expect(S.param([a, b])).toBe('&sets=sv07%2Csv03.5');
    expect(S.where([a])).toBe('Stellar Crown');
    expect(S.where([a, b])).toBe('the chosen sets');
  });
});
