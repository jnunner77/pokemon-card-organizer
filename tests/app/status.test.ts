import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/status.js is a plain browser script; load it the way the page does.
type Card = { id: string; status?: string; placeholder?: boolean; watchlist?: boolean; sale?: object | null };
type Plan = { change: string[]; same: number; placeholder: number; quickSold: number; traded: number; status: string };
type Status = {
  plan: (cards: (Card | undefined)[], status: string) => Plan;
  summary: (p: Plan, saved: number) => string;
  leftAlone: (p: Plan) => string;
  shared: (cards: Card[]) => string;
  statusOf: (c: Card) => string;
  ask: (p: Plan) => string;
  cantSell: (c: Card) => string;
};
const sandbox = { window: {} as { BinderStatus: Status } };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/status.js'), 'utf8'), sandbox);
const { plan, summary, leftAlone, shared, statusOf, ask, cantSell } = sandbox.window.BinderStatus;
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const inBinder: Card = { id: 'a' };
const listed: Card = { id: 'b', status: 'listed' };
const ph: Card = { id: 'c', placeholder: true };
const quickSold: Card = { id: 'd', status: 'sold', sale: { soldCAD: 20 } };
const keptPlaceOnly: Card = { id: 'e', status: 'sold', sale: { from: { binderId: 'b1', page: 1, slot: 2 } } };
const soldByHand: Card = { id: 'e', status: 'sold' };
const grading: Card = { id: 'f', status: 'grading' };

describe('a quick status change', () => {
  it('lists cards for sale, leaving the ones already listed', () => {
    expect(plain(plan([inBinder, listed, grading], 'listed'))).toEqual({ change: ['a', 'f'], same: 1, placeholder: 0, quickSold: 0, traded: 0, status: 'listed' });
  });

  it("doesn't list, grade, sell or trade a placeholder, but can put it back in the binder", () => {
    for (const s of ['listed', 'grading', 'sold', 'traded']) expect(plan([ph], s).placeholder).toBe(1);
    expect(plain(plan([{ ...ph, status: 'listed' }], 'binder').change)).toEqual(['c']);
  });

  it('leaves a card sold with Quick sell alone, whatever status is chosen', () => {
    for (const s of ['binder', 'listed', 'grading', 'sold', 'traded']) expect(plan([quickSold], s)).toMatchObject({ change: [], quickSold: 1 });
  });

  it("sends only cards that can be sold to Quick sell, and says why the rest weren't", () => {
    const traded: Card = { id: 'g', status: 'traded' };
    const p = plan([inBinder, listed, traded, ph, soldByHand, quickSold], 'sold');
    expect(plain(p.change)).toEqual(['a', 'b']);
    expect(leftAlone(p)).toBe('1 was already sold; 1 is a placeholder; 1 was traded; 1 was sold with Quick sell (undo the sale to change it)');
    expect(summary(plan([traded], 'sold'), 0)).toBe('Nothing changed. Left as they were: 1 was traded.');
    expect(plain(plan([traded], 'binder').change)).toEqual(['g']);
  });

  it('can put a card marked sold by hand back', () => {
    expect(plain(plan([soldByHand], 'binder').change)).toEqual(['e']);
  });

  it('counts a blank status as In binder', () => {
    expect(statusOf(inBinder)).toBe('binder');
    expect(plan([inBinder], 'binder').same).toBe(1);
    expect(shared([inBinder, { id: 'x', status: 'binder' }])).toBe('binder');
    expect(shared([inBinder, listed])).toBe('');
  });

  it('skips cards that are gone', () => {
    expect(plain(plan([undefined, inBinder], 'listed').change)).toEqual(['a']);
  });

  it('says what changed and why any cards were left as they were', () => {
    expect(summary(plan([inBinder, grading], 'listed'), 2)).toBe('2 cards listed for sale');
    expect(summary(plan([inBinder], 'binder'), 0)).toBe('Nothing changed. Left as they were: 1 was already in the binder.');
    expect(summary(plan([inBinder, listed, ph, quickSold], 'listed'), 1)).toBe(
      '1 card listed for sale. Left as they were: 1 was already listed for sale; 1 is a placeholder; 1 was sold with Quick sell (undo the sale to change it).',
    );
    expect(summary(plan([grading], 'binder'), 1)).toBe('1 card back in the binder');
  });

  it('does not count a sale that only remembers where the card was as Quick sold', () => {
    expect(plan([keptPlaceOnly], 'binder')).toMatchObject({ change: ['e'], quickSold: 0 });
  });
});

describe('asking before a change', () => {
  const b = (id: string): Card => ({ id });
  it('asks nothing for one change or none', () => {
    expect(ask(plan([b('a')], 'listed'))).toBe('');
    expect(ask(plan([listed], 'listed'))).toBe('');
  });
  it('asks with the count of cards that change', () => {
    expect(ask(plan([b('a'), b('b')], 'listed'))).toBe('List 2 cards for sale?');
    expect(ask(plan([b('a'), b('b'), b('c')].map((c) => ({ ...c, status: 'listed' })), 'binder'))).toBe('Put 3 cards back in the binder?');
    expect(ask(plan([b('a'), b('b')], 'grading'))).toBe('Mark 2 cards as out for grading?');
    expect(ask(plan([b('a'), b('b')], 'traded'))).toBe('Mark 2 cards as traded?');
  });
  it('asks nothing for sold, which opens Quick sell', () => {
    expect(ask(plan([b('a'), b('b'), b('c')], 'sold'))).toBe('');
  });
  it('says which cards are left as they are', () => {
    const p = plan([b('a'), b('b'), listed], 'listed');
    expect(ask(p)).toBe(`List 2 cards for sale? Left as they are: ${leftAlone(p)}.`);
    expect(ask(p)).toContain('1 was already listed for sale');
  });
});

describe('why a card can\'t be sold', () => {
  it('says nothing for a card that can be sold', () => {
    expect(cantSell(inBinder)).toBe('');
    expect(cantSell(listed)).toBe('');
  });
  it('refuses placeholders, watchlist cards and traded cards, each with its reason', () => {
    expect(cantSell(ph)).toBe("A placeholder can't be sold.");
    expect(cantSell({ ...ph, watchlist: true })).toBe("It's on your watchlist: tap I got it when you have it, then sell it.");
    expect(cantSell({ id: 'g', status: 'traded' })).toBe("A traded card can't be sold.");
  });
});
