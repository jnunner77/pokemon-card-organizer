import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/layout.js is a plain browser script; load it the way the page does.
type Spot = { page: number; slot: number };
type Card = { id: string; page?: number | null; slot?: number | null };
type Layout = { places: Card[] } | null | undefined;
type Restore = (pockets: number, cards: Card[], layout: Layout, units?: string[][]) => { moves: ({ id: string } & Spot)[]; moved: number; added: number };
const sandbox = { window: {} as { BinderLayout: { restore: Restore; current: (pockets: number, cards: Card[], layout: Layout, units?: string[][]) => boolean; pageAfterResize: (page: number, from: number, to: number) => number; pageAfterSave: (page: number, from: number | null, to: number | null) => number | null; widthOf: (pockets: number, cards: Card[], layout: Layout) => number; pageInView: (page: number, lastPage: number, held?: number) => number } } };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/layout.js'), 'utf8'), sandbox);
const { restore, current, pageAfterResize, pageAfterSave, widthOf, pageInView } = sandbox.window.BinderLayout;
const c = (id: string, page: number | null, slot: number | null) => ({ id, page, slot });

describe("putting a binder back in its own layout", () => {
  // Saved before sorting: a gap at page 1 #2, and page 2 #3.
  const layout = { places: [c('a', 1, 1), c('b', 1, 3), c('c', 2, 3)] };
  // Then sorted (by price, say): from page 1, pocket 1, no gaps.
  const sorted = [c('c', 1, 1), c('a', 1, 2), c('b', 1, 3)];

  it('sends every card back to its saved page and pocket, gaps included', () => {
    expect(restore(4, sorted, layout)).toEqual({ moves: [c('c', 2, 3), c('a', 1, 1), c('b', 1, 3)], moved: 2, added: 0 });
    expect(current(4, sorted, layout)).toBe(false);
    expect(current(4, [c('a', 1, 1), c('b', 1, 3), c('c', 2, 3)], layout)).toBe(true);
  });

  it('puts cards added since after the last saved card, in their current order', () => {
    const r = restore(4, [...sorted, c('n2', 2, 1), c('n1', 1, 4), c('loose', null, null)], layout);
    expect(r.added).toBe(3);
    expect(r.moves.filter((m) => !['a', 'b', 'c'].includes(m.id))).toEqual([c('n2', 3, 1), c('n1', 2, 4), c('loose', 3, 2)]);
  });

  it('skips cards removed since, and saved places that no longer fit the page', () => {
    const r = restore(4, [c('a', 1, 2), c('c', 1, 1)], { places: [...layout.places, c('d', 3, 4)] });
    expect(r.moves).toEqual([c('a', 1, 1), c('c', 2, 3)]);
    // The binder now has 2 pockets a page: c's #3 no longer exists, so it follows the last saved card.
    expect(restore(2, [c('a', 1, 2), c('c', 1, 1)], layout).moves).toEqual([c('a', 1, 1), c('c', 1, 2)]);
  });

  it('never puts two cards in one pocket, even from a damaged layout', () => {
    const r = restore(4, [c('a', 1, 1), c('b', 1, 2)], { places: [c('a', 1, 1), c('b', 1, 1), c('a', 2, 2)] });
    expect(r.moves).toEqual([c('a', 1, 1), c('b', 1, 2)]);
    expect(restore(4, [c('a', 1, 2)], null).moves).toEqual([c('a', 1, 1)]);
  });
});

describe('putting a binder with stacked pockets back in its layout', () => {
  const layout = { places: [c('a1', 1, 1), c('a2', 1, 1), c('b', 1, 3), c('c', 2, 3)] };
  // Sorted: the a copies (one pocket) first, then c, then b.
  const sorted = [c('c', 1, 2), c('a1', 1, 1), c('a2', 1, 1), c('b', 1, 3)];
  const units = [['a1', 'a2'], ['c'], ['b']];

  it('sends the copies of a pocket back together', () => {
    expect(restore(4, sorted, layout, units)).toEqual({ moves: [c('c', 2, 3), c('a1', 1, 1), c('a2', 1, 1), c('b', 1, 3)], moved: 1, added: 0 });
    expect(current(4, [c('a1', 1, 1), c('a2', 1, 1), c('b', 1, 3), c('c', 2, 3)], layout, units)).toBe(true);
    expect(current(4, sorted, layout, units)).toBe(false);
  });

  it('treats each card as its own unit without units', () => {
    expect(restore(4, sorted, layout).moves).toEqual(restore(4, sorted, layout, [['c'], ['a1'], ['a2'], ['b']]).moves);
  });

  it('puts a copy stacked since the layout was saved with its stack, leaving its old pocket empty', () => {
    const saved = { places: [c('a1', 1, 1), c('a2', 1, 2), c('b', 1, 3)] };
    const now = [c('a1', 2, 1), c('a2', 2, 1), c('b', 2, 2)];
    expect(restore(4, now, saved, [['a1', 'a2'], ['b']])).toEqual({ moves: [c('a1', 1, 1), c('a2', 1, 1), c('b', 1, 3)], moved: 3, added: 0 });
  });

  it('gives a place saved for two units to the first, and the other follows the last saved place', () => {
    const shared = { places: [c('a', 1, 1), c('b', 1, 1), c('c', 1, 2)] };
    const r = restore(4, [c('a', 2, 1), c('b', 2, 2), c('c', 2, 3)], shared, [['a'], ['b'], ['c']]);
    expect(r.moves).toEqual([c('a', 1, 1), c('b', 1, 3), c('c', 1, 2)]);
    expect(r.added).toBe(1);
  });

  it('counts the cards of the units added since', () => {
    const r = restore(4, [...sorted, c('n1', 2, 1), c('n2', 2, 1)], layout, [...units, ['n1', 'n2']]);
    expect(r.added).toBe(2);
    expect(r.moves.slice(-2)).toEqual([c('n1', 2, 4), c('n2', 2, 4)]);
  });
});

describe('the page shown after the pockets per page change', () => {
  it('is the page now holding the cards you were looking at', () => {
    expect(pageAfterResize(8, 4, 9)).toBe(4); // cards 29–32 are on page 4 of 9-pocket pages
    expect(pageAfterResize(2, 9, 4)).toBe(3); // cards 10–18 start on page 3 of 4-pocket pages
    expect(pageAfterResize(1, 16, 4)).toBe(1);
    expect(pageAfterResize(3, 12, 16)).toBe(2);
  });

  it('holds the first pocket of the old page, for every pair of sizes both ways', () => {
    const sizes = [4, 9, 12, 16];
    for (const from of sizes) for (const to of sizes) for (let page = 1; page <= 40; page++) {
      const first = (page - 1) * from; // the old page's first pocket, counted from 0
      const shown = pageAfterResize(page, from, to);
      expect(first >= (shown - 1) * to && first < shown * to, `${from}→${to} page ${page}`).toBe(true);
    }
  });

  it('after a round trip, holds the first card of the page in between, and is the same page where pages line up', () => {
    const sizes = [4, 9, 12, 16];
    for (const a of sizes) for (const b of sizes) for (let page = 1; page <= 40; page++) {
      const between = pageAfterResize(page, a, b), back = pageAfterResize(between, b, a);
      const first = (between - 1) * b;
      expect(first >= (back - 1) * a && first < back * a, `${a}→${b}→${a} page ${page}`).toBe(true);
      if (((page - 1) * a) % b === 0) expect(back, `${a}→${b}→${a} page ${page} lines up`).toBe(page);
    }
    expect(pageAfterResize(pageAfterResize(3, 4, 16), 16, 4)).toBe(1); // page 3 of 4 is inside 16-pocket page 1
    expect(pageAfterResize(pageAfterResize(5, 4, 16), 16, 4)).toBe(5);
    expect(pageAfterResize(pageAfterResize(2, 4, 9), 9, 4)).toBe(1);
  });

  it('when the binder settings are saved: moves the page only if the size changed, from the page before saving', () => {
    expect(pageAfterSave(8, 4, 9)).toBe(4);
    expect(pageAfterSave(2, 9, 4)).toBe(3);
    expect(pageAfterSave(8, 9, 9)).toBe(null); // renamed only
    expect(pageAfterSave(1, null, null)).toBe(null); // a display case
    expect(pageAfterSave(1, null, 9)).toBe(null); // can't happen with cards in it; nothing to follow
  });

  it('reads a binder left with cards past its page at the width the server reads it', () => {
    expect(widthOf(9, [c('a', 1, 9), c('b', 2, 1), c('loose', null, null)], null)).toBe(9);
    // stored as 4 by an older version, with cards still in pockets 5–9: read as 9-pocket pages
    const scrambled = [c('a', 1, 1), c('b', 1, 6), c('c', 8, 2)];
    expect(widthOf(4, scrambled, null)).toBe(9);
    expect(widthOf(4, [c('a', 1, 1)], { places: [c('a', 1, 11)] })).toBe(12);
    // saving 9 pockets moves nothing on the server, so the page stays where it is
    expect(pageAfterSave(8, widthOf(4, scrambled, null), 9)).toBe(null);
    // saving 4 (the size it says it has) puts the cards back in order, and the page follows them
    expect(pageAfterSave(2, widthOf(4, scrambled, null), 4)).toBe(3);
    expect(pageAfterSave(8, widthOf(4, scrambled, null), 16)).toBe(4);
  });

  it('keeps the page it was sent to while the moved cards are still on their way', () => {
    // 9-pocket, 3 pages of cards, on page 3, saved as 4 pockets: the cards will fill 7 pages
    const go = pageAfterSave(3, 9, 4);
    expect(go).toBe(5);
    expect(pageInView(go ?? 0, 3, go ?? 0)).toBe(5); // the cards haven't arrived: still page 5
    expect(pageInView(go ?? 0, 3)).toBe(4); // without holding it, the old cards would pull it back
    expect(pageInView(5, 7, 5)).toBe(5); // and once they're in
    expect(pageInView(9, 3)).toBe(4);
    expect(pageInView(0, 3)).toBe(1);
  });

  it('ignores a pocket with no page when reading the width', () => {
    expect(widthOf(4, [c('a', null, 9)], null)).toBe(4);
  });

  it('treats a missing or odd page as page 1', () => {
    expect(pageAfterResize(0, 9, 4)).toBe(1);
    expect(pageAfterResize(Number.NaN, 9, 4)).toBe(1);
  });
});
