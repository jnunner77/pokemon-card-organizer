import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/scanbatch.js is a plain browser script; load it the way the page does.
interface Hit { id: string; name?: string; set?: string; number?: string; card?: unknown }
interface Row {
  key: string; state: string; read: string; by: string; why: string; lang: string | null; queries: string[]; box: string;
  hits: Hit[]; pick: Hit | null; copy?: boolean; card?: unknown; error: string; printings: unknown[] | null; pi: number;
  number: string | null; every: string | null; scoped: boolean;
}
interface Reading { number?: string | null; read: string; lang: 'en' | 'ja' | null; partial: boolean; box: string; queries: string[] }
interface Counts { total: number; found: number; busy: number; attention: number }
interface Pocket { page: number | null; slot: number | null }
const sandbox = {
  window: {} as {
    BinderScanBatch: {
      MAX: number;
      row: (key: string) => Row;
      afterRead: (r: Row, reading: Reading, by: string, why: string) => Row;
      afterSearch: (r: Row, ans: { query: string; hits: Hit[]; error: string }, max?: number, scoped?: boolean) => Row;
      plainAt: (hits: Hit[]) => number;
      reopen: (r: Row) => Row;
      widen: (r: Row, sets: string) => Row;
      widened: (r: Row, sets: string) => boolean;
      chooseText: (r: Row) => string;
      choose: (r: Row, i: number) => Row;
      retype: (r: Row, text: string) => Row;
      counts: (rows: Row[]) => Counts;
      allReady: (rows: Row[], needPrintings: boolean) => boolean;
      pockets: (perPage: number | null, busy: (page: number, slot: number) => boolean, start: { page: number; slot: number }, n: number) => Pocket[];
      startPocket: (page: string, slot: string, perPage: number) => { page: number; slot: number } | null;
      addLabel: (n: number, where: string) => string;
      statusText: (c: Counts) => string;
      tradeSplit: (rows: Row[], have: number, max: number, taken: (r: Row) => boolean) => { add: Row[]; left: Row[]; why: string };
      tradeText: (done: number, left: number, where: string, why: string, max: number) => string;
      partialText: (done: number) => string;
      addedText: (n: number, where: string, from: string) => string;
      canCopy: (r: Row, needPrintings: boolean) => boolean;
      copyRow: (r: Row, key: string, pick?: Hit | null) => Row | null;
      insertAfter: (rows: Row[], key: string, row: Row) => Row[];
      copyPick: (cards: { id: string }[], card: { id: string }, same: (a: { id: string }, b: { id: string }) => boolean, gone: Set<string>) => { card: { id: string }; score: number; copies: number } | null;
      noCopyText: (name?: string) => string;
    };
  },
};
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/scanbatch.js'), 'utf8'), sandbox);
const B = sandbox.window.BinderScanBatch;

const reading = (o: Partial<Reading> = {}): Reading => ({ read: 'MEW 199/165', lang: 'en', partial: false, box: 'MEW 199/165', queries: ['MEW 199/165', '199/165'], ...o });
const found = (key: string, printings: unknown[] | null = null): Row => ({ ...B.row(key), state: 'found', pick: { id: key }, printings });

describe('a scanned row', () => {
  it('starts reading', () => {
    expect(B.row('a')).toMatchObject({ key: 'a', state: 'reading', queries: [], hits: [], pick: null, printings: null });
    expect(B.MAX).toBe(50);
  });

  it('is searching after a read with a number, and unread without one', () => {
    const r = B.row('a');
    expect(B.afterRead(r, reading(), 'claude', '')).toMatchObject({ state: 'searching', by: 'claude', queries: ['MEW 199/165', '199/165'], box: 'MEW 199/165' });
    expect(B.afterRead(r, reading({ partial: true, box: 'Pikachu', queries: [] }), 'phone', 'Claude is off')).toMatchObject({ state: 'unread', box: 'Pikachu', why: 'Claude is off' });
    expect(r.state).toBe('reading');
  });

  it('ends found, to choose from, not found or failed by its search', () => {
    const r = B.afterRead(B.row('a'), reading(), 'claude', '');
    expect(B.afterSearch(r, { query: 'q', hits: [{ id: '1' }], error: '' })).toMatchObject({ state: 'found', pick: { id: '1' } });
    expect(B.afterSearch(r, { query: 'q', hits: [], error: '' })).toMatchObject({ state: 'none', box: 'q' });
    expect(B.afterSearch(r, { query: 'q', hits: [], error: 'down' })).toMatchObject({ state: 'failed', error: 'down', box: 'q' });
    const many = Array.from({ length: 7 }, (_, i) => ({ id: String(i) }));
    const c = B.afterSearch(r, { query: 'q', hits: many, error: '' });
    expect(c.state).toBe('choose');
    expect(c.hits).toHaveLength(6);
    expect(c.pick).toBeNull();
  });

  it('chooses a match, ignoring one that is not there', () => {
    const c = B.afterSearch(B.row('a'), { query: 'q', hits: [{ id: '1' }, { id: '2' }], error: '' });
    expect(B.choose(c, 1)).toMatchObject({ state: 'found', pick: { id: '2' } });
    expect(B.choose(c, 2)).toBe(c);
    expect(B.choose(c, -1)).toBe(c);
  });

  it('searches again for what was typed, unless it is blank', () => {
    const r = { ...B.row('a'), state: 'none', box: 'old' };
    expect(B.retype(r, '  199/165 ')).toMatchObject({ state: 'searching', queries: ['199/165'], box: '  199/165 ', error: '' });
    expect(B.retype(r, '   ')).toBe(r);
  });
});

describe('the list', () => {
  const rows = [found('a'), B.row('b'), { ...B.row('c'), state: 'searching' }, { ...B.row('d'), state: 'none' }, { ...B.row('e'), state: 'choose' }, { ...B.row('f'), state: 'unread' }, { ...B.row('g'), state: 'failed' }];

  it('counts what is found, busy and needs the person', () => {
    expect(B.counts(rows)).toEqual({ total: 7, found: 1, busy: 2, attention: 4 });
    expect(B.counts([])).toEqual({ total: 0, found: 0, busy: 0, attention: 0 });
  });

  it('is ready when every row is found, and for a binder has its printings', () => {
    expect(B.allReady([], false)).toBe(false);
    expect(B.allReady([found('a'), found('b')], false)).toBe(true);
    expect(B.allReady([found('a'), B.row('b')], false)).toBe(false);
    expect(B.allReady([found('a', [{}]), found('b')], true)).toBe(false);
    expect(B.allReady([found('a', [{}]), found('b', [{}])], true)).toBe(true);
  });

  it('says what it holds', () => {
    expect(B.statusText(B.counts([]))).toBe('Nothing scanned yet');
    expect(B.statusText(B.counts([found('a')]))).toBe('1 card');
    expect(B.statusText({ total: 3, found: 1, busy: 1, attention: 1 })).toBe('3 cards · 1 reading · 1 needs you');
    expect(B.statusText({ total: 4, found: 1, busy: 0, attention: 3 })).toBe('4 cards · 3 need you');
    expect(B.addLabel(1, 'Red')).toBe('Add 1 card to Red');
    expect(B.addLabel(3, 'Red')).toBe('Add 3 cards to Red');
  });
});

describe('where the cards go', () => {
  const taken = (...at: [number, number][]) => (p: number, s: number) => at.some(([a, b]) => a === p && b === s);

  it('starts at the start pocket when it is empty', () => {
    expect(B.pockets(9, taken(), { page: 2, slot: 3 }, 3)).toEqual([{ page: 2, slot: 3 }, { page: 2, slot: 4 }, { page: 2, slot: 5 }]);
  });

  it('skips full pockets, in order', () => {
    expect(B.pockets(9, taken([1, 2], [1, 4]), { page: 1, slot: 1 }, 3)).toEqual([{ page: 1, slot: 1 }, { page: 1, slot: 3 }, { page: 1, slot: 5 }]);
    expect(B.pockets(9, taken([1, 1]), { page: 1, slot: 1 }, 1)).toEqual([{ page: 1, slot: 2 }]);
  });

  it('goes on to the next page, and to new pages past the last card', () => {
    expect(B.pockets(4, taken([1, 4]), { page: 1, slot: 3 }, 4)).toEqual([{ page: 1, slot: 3 }, { page: 2, slot: 1 }, { page: 2, slot: 2 }, { page: 2, slot: 3 }]);
    expect(B.pockets(4, taken([1, 1], [1, 2], [1, 3], [1, 4]), { page: 1, slot: 1 }, 2)).toEqual([{ page: 2, slot: 1 }, { page: 2, slot: 2 }]);
  });

  it('never goes back before the start, even when earlier pockets are empty', () => {
    const got = B.pockets(4, taken(), { page: 2, slot: 2 }, 5);
    expect(got[0]).toEqual({ page: 2, slot: 2 });
    expect(got.every(p => (p.page ?? 0) > 2 || ((p.page ?? 0) === 2 && (p.slot ?? 0) >= 2))).toBe(true);
  });

  it('puts every card in a display case, with no pocket', () => {
    expect(B.pockets(null, taken(), { page: 1, slot: 1 }, 2)).toEqual([{ page: null, slot: null }, { page: null, slot: null }]);
  });

  it('reads the start pocket typed in', () => {
    expect(B.startPocket('2', '5', 9)).toEqual({ page: 2, slot: 5 });
    expect(B.startPocket(' 1 ', '9', 9)).toEqual({ page: 1, slot: 9 });
    expect(B.startPocket('1', '10', 9)).toBeNull();
    expect(B.startPocket('1', '0', 9)).toBeNull();
    expect(B.startPocket('0', '1', 9)).toBeNull();
    expect(B.startPocket('2.5', '1', 9)).toBeNull();
    expect(B.startPocket('', '1', 9)).toBeNull();
    expect(B.startPocket('1', '', 9)).toBeNull();
  });
});

describe('adding what was scanned', () => {
  const rows = ['a', 'b', 'c', 'd'].map(k => found(k));

  it('puts every row on a side with room', () => {
    expect(B.tradeSplit(rows, 0, 100, () => false)).toMatchObject({ left: [], why: '' });
    expect(B.tradeSplit(rows, 0, 100, () => false).add).toHaveLength(4);
  });

  it('stops when the side is full, keeping the rest', () => {
    const r = B.tradeSplit(rows, 98, 100, () => false);
    expect(r.add.map(x => x.key)).toEqual(['a', 'b']);
    expect(r.left.map(x => x.key)).toEqual(['c', 'd']);
    expect(r.why).toBe('full');
    expect(B.tradeSplit(rows, 100, 100, () => false).add).toHaveLength(0);
  });

  it('stops at a card already in the trade', () => {
    const r = B.tradeSplit(rows, 0, 100, x => x.key === 'c');
    expect(r.add.map(x => x.key)).toEqual(['a', 'b']);
    expect(r.left.map(x => x.key)).toEqual(['c', 'd']);
    expect(r.why).toBe('dup');
  });

  it('says what happened', () => {
    expect(B.tradeText(1, 0, 'I give', '', 100)).toBe('Added 1 card to I give.');
    expect(B.tradeText(3, 0, 'Dealer gives', '', 100)).toBe('Added 3 cards to Dealer gives.');
    expect(B.tradeText(2, 2, 'I give', 'full', 100)).toBe('2 added; 2 not added (a side holds at most 100 cards).');
    expect(B.tradeText(0, 1, 'I give', 'dup', 100)).toBe('0 added; 1 not added (already in the trade).');
    expect(B.partialText(2)).toBe('2 added; the rest are still here. Try Add again.');
    expect(B.partialText(0)).toBe("Couldn't add them. Try Add again.");
    expect(B.addedText(2, 'Red', 'Page 1 · Pocket 3')).toBe('Added 2 cards to Red, from Page 1 · Pocket 3. Looking up their prices and pictures…');
    expect(B.addedText(1, 'Case', '')).toBe('Added 1 card to Case. Looking up their prices and pictures…');
  });
});

describe('copies of a row', () => {
  it('can be made of a found row only, with printings loaded for a binder', () => {
    expect(B.canCopy(found('a'), false)).toBe(true);
    for (const state of ['reading', 'searching', 'choose', 'none', 'unread', 'failed']) expect(B.canCopy({ ...found('a'), state }, false)).toBe(false);
    expect(B.canCopy(found('a'), true)).toBe(false);
    expect(B.canCopy(found('a', []), true)).toBe(true);
  });

  it('copyRow makes another found row with its own key', () => {
    const r = { ...found('a', [{ label: 'holo' }]), pi: 1, by: 'claude', read: 'MEW 1', error: 'x', card: { n: 1 } };
    const c = B.copyRow(r, 'b');
    expect(c).toMatchObject({ key: 'b', copy: true, state: 'found', pick: { id: 'a' }, pi: 1, card: { n: 1 }, by: '', read: '', why: '', error: '' });
    expect(c?.printings).toEqual(r.printings);
    expect(c?.printings).not.toBe(r.printings);
    expect(r.key).toBe('a');
    expect(B.copyRow({ ...r, state: 'none' }, 'b')).toBeNull();
    expect(B.copyRow(r, 'c', { id: 'z' })).toMatchObject({ pick: { id: 'z' }, hits: [{ id: 'z' }] });
  });

  it('insertAfter puts a row after its original without changing the list', () => {
    const rows = [found('a'), found('b'), found('c')];
    expect(B.insertAfter(rows, 'a', found('x')).map(r => r.key)).toEqual(['a', 'x', 'b', 'c']);
    expect(B.insertAfter(rows, 'c', found('x')).map(r => r.key)).toEqual(['a', 'b', 'c', 'x']);
    expect(B.insertAfter(rows, 'q', found('x'))).toBe(rows);
    expect(rows).toHaveLength(3);
  });

  it('give each copy the next free pocket, across pages', () => {
    const taken = (p: number, s: number) => p === 1 && (s === 1 || s === 2);
    expect(B.pockets(9, taken, { page: 1, slot: 1 }, 4).map(p => p.slot)).toEqual([3, 4, 5, 6]);
    expect(B.pockets(9, (p, s) => p === 1 && s === 2, { page: 1, slot: 1 }, 4).map(p => p.slot)).toEqual([1, 3, 4, 5]);
    expect(B.pockets(4, () => false, { page: 1, slot: 3 }, 4)).toEqual([{ page: 1, slot: 3 }, { page: 1, slot: 4 }, { page: 2, slot: 1 }, { page: 2, slot: 2 }]);
  });

  it('copyPick takes the first other card that is the same and not gone', () => {
    const cards = [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }];
    const yes = () => true;
    expect(B.copyPick(cards, { id: '1' }, yes, new Set())?.card.id).toBe('2');
    expect(B.copyPick(cards, { id: '1' }, yes, new Set(['2']))).toMatchObject({ card: { id: '3' }, score: 0, copies: 1 });
    expect(B.copyPick(cards, { id: '1' }, (a, b) => a.id === '4' && b.id === '1', new Set())?.card.id).toBe('4');
    expect(B.copyPick(cards, { id: '1' }, () => false, new Set())).toBeNull();
    expect(B.copyPick([{ id: '1' }], { id: '1' }, yes, new Set())).toBeNull();
  });

  it('says there is no other copy', () => {
    expect(B.noCopyText('Pikachu')).toContain('no other copy of Pikachu');
    expect(B.noCopyText()).toContain('no other copy of this card');
  });

  it('counts copies as found and fills the 50', () => {
    const rows = Array.from({ length: B.MAX }, (_, i) => (i ? B.copyRow(found('a', []), 'k' + i) : found('a', [])) as Row);
    expect(B.counts(rows)).toMatchObject({ total: 50, found: 50, attention: 0 });
    expect(B.allReady(rows, true)).toBe(true);
  });
});

describe('a row searched in the chosen sets', () => {
  const hit = (id: string, name = 'Pikachu', number = '025', set = '151'): Hit => ({ id, name, number, set });
  const searching = (number: string | null = '199/165'): Row => B.afterRead(B.row('a'), reading({ number }), 'claude', '');
  const ans = (query: string, hits: Hit[]) => ({ query, hits, error: '' });

  it('is offered to tap, never picked, when only the name matches', () => {
    const r = B.afterSearch(searching(), ans('Charizard ex', [hit('x')]), undefined, true);
    expect(r).toMatchObject({ state: 'choose', pick: null, scoped: true });
    expect(B.chooseText(r)).toBe("The number read isn't in these sets, only the name matches. Tap it if it's yours.");
    // The number matched, nothing read, or every set searched: one match is picked.
    expect(B.afterSearch(searching(), ans('MEW 199/165', [hit('x')]), undefined, true).state).toBe('found');
    expect(B.afterSearch(searching(null), ans('Charizard ex', [hit('x')]), undefined, true).state).toBe('found');
    expect(B.afterSearch(searching(), ans('Charizard ex', [hit('x')])).state).toBe('found');
    expect(B.chooseText(B.afterSearch(searching(), ans('199/165', [hit('x'), hit('y', 'Mew')]), undefined, true))).toBe('2 cards match. Tap yours.');
  });

  it('remembers it was scoped when nothing matches or the search fails', () => {
    expect(B.afterSearch(searching(), ans('x', []), undefined, true)).toMatchObject({ state: 'none', scoped: true });
    expect(B.afterSearch(searching(), { query: 'x', hits: [], error: 'down' }, undefined, true)).toMatchObject({ state: 'failed', scoped: true });
  });

  it('picks the plain card among its pattern versions, first', () => {
    const balls = [hit('b', 'Pikachu (Poke Ball Pattern)'), hit('a'), hit('c', 'Pikachu (Master Ball Pattern)')];
    expect(B.plainAt(balls)).toBe(1);
    const r = B.afterSearch(searching(null), ans('pikachu', balls), 2);
    expect(r).toMatchObject({ state: 'found', pick: { id: 'a' } });
    expect(r.hits.map(h => h.id)).toEqual(['a', 'b']);
    expect(B.plainAt([hit('a'), hit('b', 'Pikachu ex')])).toBe(-1);
    expect(B.plainAt([hit('a'), hit('b', 'Pikachu (Promo)', '026')])).toBe(-1);
    expect(B.plainAt([hit('a'), hit('b', 'Pikachu (Promo)', '025', 'Other')])).toBe(-1);
    expect(B.plainAt([hit('a'), hit('b')])).toBe(-1);
    expect(B.plainAt([hit('a')])).toBe(-1);
    expect(B.plainAt([{ ...hit('a'), card: {} }, { ...hit('b', 'Pikachu (Promo)'), card: {} }])).toBe(-1);
  });

  it('can go back to choosing when there were other matches', () => {
    const r = B.choose(B.afterSearch(searching(null), ans('x', [hit('a'), hit('b', 'Mew')])), 1);
    expect(B.reopen({ ...r, printings: [1], pi: 1, card: {} })).toMatchObject({ state: 'choose', pick: null, card: null, printings: null, pi: 0 });
    const one = B.afterSearch(searching(null), ans('x', [hit('a')]));
    expect(B.reopen(one)).toBe(one);
  });

  it('is searched again in every set, for what was read or what its box says now', () => {
    const none = B.afterSearch(searching(), ans('199/165', []), undefined, true);
    const w = B.widen(none, '&sets=sv07');
    expect(w).toMatchObject({ state: 'searching', every: '&sets=sv07', hits: [], pick: null, queries: ['MEW 199/165', '199/165'] });
    expect(B.widen({ ...none, box: '  ' }, '').queries).toEqual(none.queries);
    expect(B.widen({ ...none, box: ' Charizard ' }, '').queries).toEqual(['Charizard']);
    expect(B.retype(w, 'Mew')).toMatchObject({ every: '&sets=sv07', number: null });
  });

  it('keeps searching every set only while the chosen sets stay the same', () => {
    expect(B.widened(B.row('a'), '')).toBe(false);
    const w = B.retype(B.widen(B.afterSearch(searching(), ans('199/165', []), undefined, true), '&sets=sv07'), 'Mew');
    expect(B.widened(w, '&sets=sv07')).toBe(true);
    expect(B.widened(w, '&sets=sv07%2Csv03')).toBe(false);
    expect(B.widened(w, '')).toBe(false);
  });
});
