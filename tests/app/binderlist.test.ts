import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/binderlist.js is a plain browser script; load it (after search.js) the way the page does.
interface Binder { id: string; name: string; kind?: string; owner?: string; order?: number }
interface Card { binderId?: string | null; page?: number; status?: string; placeholder?: boolean; value?: number }
interface Stats { n: number; owned: number; ph: number; value: number; pages: number }
interface Group { key: string; label: string; items: Binder[] }
interface BinderList {
  SORTS: [string, string][];
  summarise: (cards: Card[], rules: { held: (c: Card) => boolean; owned: (c: Card) => boolean; valueOf: (c: Card) => number | null }) => Map<string, Stats>;
  ordered: (binders: Binder[], sort?: string, stats?: Map<string, Partial<Stats>>) => Binder[];
  matches: (b: Binder, q: string) => boolean;
  owners: (binders: Binder[]) => string[];
  groups: (binders: Binder[], o: { query?: string; owner?: string | null; sort?: string; stats?: Map<string, Partial<Stats>>; recent?: string[]; current?: string }) => Group[];
  visited: (recent: string[], id: string) => string[];
  neighbours: (list: Binder[], id?: string) => { prev: string | null; next: string | null };
  highlighted: (keys: string[], o: { key: string | null; query?: string; current?: string }) => string | null;
  step: (keys: string[], key: string | null, d: 1 | -1) => string | null;
}
const sandbox = { window: {} as { BinderList: BinderList } };
const context = vm.createContext(sandbox);
for (const file of ['search.js', 'binderlist.js']) vm.runInContext(fs.readFileSync(path.join(import.meta.dirname, '../../public', file), 'utf8'), context);
const { SORTS, summarise, ordered, matches, owners, groups, visited, neighbours, highlighted, step } = sandbox.window.BinderList;

const held = (c: Card) => c.status !== 'sold' && c.status !== 'traded';
const rules = { held, owned: (c: Card) => held(c) && !c.placeholder, valueOf: (c: Card) => c.value ?? null };
const ids = (list: Binder[]) => list.map((b) => b.id);
const shape = (gs: Group[]) => gs.map((g) => [g.key, ids(g.items)]);

const shelf: Binder[] = [
  { id: 'b10', name: 'Binder 10', order: 1, owner: 'Megan' },
  { id: 'case', name: 'Show case', order: 2, kind: 'case', owner: 'Justin' },
  { id: 'b2', name: 'Binder 2', order: 3 },
  { id: 'vin', name: 'Vintage Pokémon', order: 4, owner: 'Justin' },
];

describe('what each binder holds', () => {
  it('counts cards, owned cards, placeholders, value and pages', () => {
    const stats = summarise([
      { binderId: 'a', page: 1, value: 2 },
      { binderId: 'a', page: 3, value: 5 },
      { binderId: 'a', placeholder: true, value: 100 },
      { binderId: 'a', status: 'sold', value: 50 }, // still in the binder, but not owned
      { binderId: 'a', status: 'sold', placeholder: true },
      { binderId: 'b' },
      { binderId: null, value: 9 },
      { value: 9 },
    ], rules);
    expect(stats.get('a')).toEqual({ n: 5, owned: 2, ph: 1, value: 7, pages: 3 });
    expect(stats.get('b')).toEqual({ n: 1, owned: 1, ph: 0, value: 0, pages: 1 });
    expect(stats.size).toBe(2);
  });
});

describe('the order binders are listed in', () => {
  const stats = new Map([['b10', { n: 1, value: 30 }], ['b2', { n: 7, value: 1 }], ['case', { n: 99, value: 999 }]]);

  it('offers four sorts', () => {
    expect(SORTS.map(([v]) => v)).toEqual(['added', 'name', 'cards', 'value']);
  });

  it('puts display cases last, whatever the sort', () => {
    expect(ids(ordered(shelf, 'added'))).toEqual(['b10', 'b2', 'vin', 'case']);
    expect(ids(ordered(shelf, 'name'))).toEqual(['b2', 'b10', 'vin', 'case']); // numbers in names count as numbers
    expect(ids(ordered(shelf, 'cards', stats))).toEqual(['b2', 'b10', 'vin', 'case']);
    expect(ids(ordered(shelf, 'value', stats))).toEqual(['b10', 'b2', 'vin', 'case']);
  });

  it('breaks ties in the order added, then by name', () => {
    expect(ids(ordered([{ id: 'z', name: 'Z', order: 1 }, { id: 'b', name: 'B', order: 2 }, { id: 'a', name: 'A', order: 2 }], 'cards', new Map()))).toEqual(['z', 'a', 'b']);
  });

  it('takes an unknown sort as the order added, and leaves the list given alone', () => {
    const before = ids(shelf);
    expect(ids(ordered(shelf, 'bogus'))).toEqual(ids(ordered(shelf, 'added')));
    ordered(shelf, 'name');
    expect(ids(shelf)).toEqual(before);
  });
});

describe('searching the binders', () => {
  const vintage = { id: 'v', name: 'Vintage Pokémon', owner: 'Justin' };

  it('ignores accents and case, and needs every word in the name or owner', () => {
    expect(matches(vintage, 'pokemon')).toBe(true);
    expect(matches(vintage, 'VINT just')).toBe(true);
    expect(matches(vintage, 'vintage megan')).toBe(false);
    expect(matches(vintage, '  ')).toBe(true);
  });

  it('knows a display case from a binder', () => {
    expect(matches({ id: 'c', name: 'Saturday', kind: 'case' }, 'display case')).toBe(true);
    expect(matches(vintage, 'display case')).toBe(false);
  });

  it('lists each owner once, blank for not set', () => {
    expect(owners(shelf)).toEqual(['Megan', 'Justin', '']);
  });
});

describe('the groups the list shows', () => {
  const many: Binder[] = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, name: `Binder ${i}`, order: i }));

  it('separates binders from display cases, leaving out empty groups', () => {
    expect(shape(groups(shelf, {}))).toEqual([['binders', ['b10', 'b2', 'vin']], ['cases', ['case']]]);
    expect(groups(shelf, {}).map((g) => g.label)).toEqual(['Binders', 'Display cases']);
    expect(shape(groups(shelf, { query: 'vintage' }))).toEqual([['binders', ['vin']]]);
    expect(shape(groups(shelf, { query: 'nothing' }))).toEqual([]);
  });

  it('narrows to one owner, including not set', () => {
    expect(shape(groups(shelf, { owner: 'Justin' }))).toEqual([['binders', ['vin']], ['cases', ['case']]]);
    expect(shape(groups(shelf, { owner: '' }))).toEqual([['binders', ['b2']]]);
  });

  it('offers the last opened from nine binders on, apart from the open one and deleted ones', () => {
    const recent = ['n3', 'gone', 'n5', 'n1', 'n7', 'n2', 'n4'];
    const gs = groups(many, { recent, current: 'n3' });
    expect(gs[0]?.label).toBe('Recently opened');
    expect(shape(gs)[0]).toEqual(['recent', ['n5', 'n1', 'n7', 'n2']]);
    expect(gs[1]?.items.length).toBe(9); // they stay in their own group too
    expect(groups(many.slice(0, 8), { recent }).map((g) => g.key)).toEqual(['binders']);
    expect(groups(many, { recent, query: 'binder' }).map((g) => g.key)).toEqual(['binders']);
    expect(groups(many, { recent, owner: '' }).map((g) => g.key)).toEqual(['binders']);
  });
});

describe('recently opened', () => {
  it('moves the binder to the front, once, keeping six', () => {
    expect(visited(['a', 'b'], 'b')).toEqual(['b', 'a']);
    expect(visited(['a', 'b', 'c', 'd', 'e', 'f'], 'g')).toEqual(['g', 'a', 'b', 'c', 'd', 'e']);
  });

  it('gives the same list back when it is already first', () => {
    const recent = ['a', 'b'];
    expect(visited(recent, 'a')).toBe(recent);
  });
});

describe('previous and next', () => {
  it('stops at the ends', () => {
    expect(neighbours(shelf, 'b10')).toEqual({ prev: null, next: 'case' });
    expect(neighbours(shelf, 'b2')).toEqual({ prev: 'case', next: 'vin' });
    expect(neighbours(shelf, 'vin')).toEqual({ prev: 'b2', next: null });
  });

  it('has neither for a view that is not a binder, or with no binders', () => {
    expect(neighbours(shelf, '__loose')).toEqual({ prev: null, next: null });
    expect(neighbours(shelf, undefined)).toEqual({ prev: null, next: null });
    expect(neighbours([], 'b10')).toEqual({ prev: null, next: null });
  });
});

describe('the highlighted row', () => {
  const keys = ['recent:b', 'binders:a', 'binders:b', 'cases:c'];

  it('stays where it is while the row is still listed', () => {
    expect(highlighted(keys, { key: 'cases:c', query: 'x', current: 'a' })).toBe('cases:c');
  });

  it('is the first match while something is typed', () => {
    expect(highlighted(keys, { key: null, query: 'b', current: 'a' })).toBe('recent:b');
    expect(highlighted(keys, { key: 'binders:gone', query: 'b' })).toBe('recent:b');
    expect(highlighted([], { key: null, query: 'b' })).toBe(null);
  });

  it('is otherwise the open binder in its own group, or none', () => {
    expect(highlighted(keys, { key: null, query: '  ', current: 'b' })).toBe('binders:b');
    expect(highlighted(keys, { key: null, current: 'c' })).toBe('cases:c');
    expect(highlighted(keys, { key: null, current: 'gone' })).toBe(null);
    expect(highlighted(keys, { key: null })).toBe(null);
  });

  it('moves with the arrows, wrapping at the ends', () => {
    expect(step(keys, 'binders:a', 1)).toBe('binders:b');
    expect(step(keys, 'binders:a', -1)).toBe('recent:b');
    expect(step(keys, 'cases:c', 1)).toBe('recent:b');
    expect(step(keys, 'recent:b', -1)).toBe('cases:c');
  });

  it('starts at the first going down and the last going up, and has nowhere to go with no rows', () => {
    expect(step(keys, null, 1)).toBe('recent:b');
    expect(step(keys, null, -1)).toBe('cases:c');
    expect(step([], null, 1)).toBe(null);
  });
});

describe('the page', () => {
  it('loads search.js, then binderlist.js, then app.js', () => {
    const html = fs.readFileSync(path.join(import.meta.dirname, '../../public/index.html'), 'utf8');
    const at = (file: string) => html.indexOf(`<script src="${file}" defer>`);
    expect(at('search.js') >= 0 && at('search.js') < at('binderlist.js') && at('binderlist.js') < at('app.js')).toBe(true);
  });
});
