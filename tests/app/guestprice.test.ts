import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/guestprice.js is a plain browser script; load it the way the page does.
type Card = Record<string, unknown>;
interface Rounding {
  increment: number;
  direction: string;
}
interface BinderGuestPrice {
  priceOf(c: Card): number | null;
  parse(s: string): number | null;
  fromInput(s: string): { guestPrice?: number | null; error?: string };
  sameText(cards: Card[]): string;
  words(n: number, price: number | null): string;
  DEFAULT_ROUNDING: Rounding;
  rounding(saved: unknown): Rounding;
  round(amount: number | null, step: number, direction: string): number | null;
  steps(r: Rounding): number[];
  roundLabel(step: number, direction: string): string;
  roundEach(cards: Card[], valueOf: (c: Card) => number | null, step: number, direction: string): { prices: Record<string, number>; skipped: number };
  eachWords(n: number, step: number, direction: string): string;
  eachNote(got: number, skipped: number, step: number, direction: string): string;
}
const sandbox = { window: {} as { BinderGuestPrice: BinderGuestPrice } };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/guestprice.js'), 'utf8'), sandbox);
const G = sandbox.window.BinderGuestPrice;

describe('the price for guests in the page', () => {
  it('reads what was typed', () => {
    expect(G.fromInput('3')).toEqual({ guestPrice: 3 });
    expect(G.fromInput('$2.50')).toEqual({ guestPrice: 2.5 });
    expect(G.fromInput('4,50')).toEqual({ guestPrice: 4.5 });
    expect(G.fromInput('  ')).toEqual({ guestPrice: null });
    for (const bad of ['abc', '0', '-2', '1.234']) expect(G.fromInput(bad).error).toMatch(/amount, like 3 or 2\.50/);
    expect(G.fromInput('$').error).toMatch(/amount, like 3 or 2\.50/);
    expect(G.parse('$')).toBeNaN();
    expect(G.parse('')).toBeNull();
    expect(G.parse('x')).toBeNaN();
  });

  it('reads a card\'s price for guests', () => {
    expect(G.priceOf({ guestPrice: 3 })).toBe(3);
    for (const bad of [0, -1, null, '3', undefined]) expect(G.priceOf({ guestPrice: bad })).toBeNull();
    expect(G.priceOf({})).toBeNull();
  });

  it('prefills the price the chosen cards share', () => {
    expect(G.sameText([{ guestPrice: 3 }, { guestPrice: 3 }])).toBe('3.00');
    expect(G.sameText([{ guestPrice: 3 }, { guestPrice: 4 }])).toBe('');
    expect(G.sameText([{ guestPrice: 3 }, {}])).toBe('');
    expect(G.sameText([{}, {}])).toBe('');
  });

  it('says what was saved', () => {
    expect(G.words(12, 3)).toBe('Guests see 12 cards at $3.00');
    expect(G.words(1, 2.5)).toBe('Guests see 1 card at $2.50');
    expect(G.words(12, null)).toBe('Guests see the market value for 12 cards');
    expect(G.words(1, null)).toBe('Guests see the market value for 1 card');
  });

  it('rounds up or down to a dollar or a step, never below one step', () => {
    expect(G.round(12.3, 1, 'up')).toBe(13);
    expect(G.round(12.3, 5, 'up')).toBe(15);
    expect(G.round(12.3, 1, 'down')).toBe(12);
    expect(G.round(12.3, 5, 'down')).toBe(10);
    for (const dir of ['up', 'down']) {
      expect(G.round(15, 5, dir)).toBe(15);
      expect(G.round(15, 1, dir)).toBe(15);
    }
    expect(G.round(3, 5, 'down')).toBe(5);
    expect(G.round(12.3, 0.5, 'up')).toBe(12.5);
    expect(G.round(21.000000001, 1, 'up')).toBe(21);
    for (const bad of [0, null, NaN, -4]) expect(G.round(bad, 5, 'up')).toBeNull();
  });

  it('offers a dollar and the step, once when they are the same', () => {
    expect(G.steps({ increment: 1, direction: 'up' })).toEqual([1]);
    expect(G.steps({ increment: 5, direction: 'up' })).toEqual([1, 5]);
    expect(G.roundLabel(1, 'up')).toBe('Round up to $1');
    expect(G.roundLabel(5, 'down')).toBe('Round down to $5');
    expect(G.roundLabel(0.5, 'down')).toBe('Round down to $0.50');
  });

  it('reads the rounding setting, with the default for what is wrong', () => {
    expect(G.DEFAULT_ROUNDING).toEqual({ increment: 5, direction: 'up' });
    expect(G.rounding({ increment: 0.5, direction: 'down' })).toEqual({ increment: 0.5, direction: 'down' });
    expect(G.rounding({ increment: 'x', direction: 'sideways' })).toEqual({ increment: 5, direction: 'up' });
    expect(G.rounding({ increment: 5000, direction: 'down' })).toEqual({ increment: 5, direction: 'down' });
    expect(G.rounding(null)).toEqual({ increment: 5, direction: 'up' });
  });

  it('rounds each card\'s own value, leaving out the cards with none', () => {
    const cards = [{ id: 'a', v: 12.3 }, { id: 'b', v: null }, { id: 'c', v: 15 }];
    const value = (c: Card) => c['v'] as number | null;
    expect(G.roundEach(cards, value, 5, 'up')).toEqual({ prices: { a: 15, c: 15 }, skipped: 1 });
    expect(G.roundEach(cards, value, 1, 'down')).toEqual({ prices: { a: 12, c: 15 }, skipped: 1 });
    expect(G.eachWords(7, 5, 'up')).toBe('Guests see 7 cards at their market value rounded up to $5');
    expect(G.eachWords(1, 0.5, 'down')).toBe('Guests see 1 card at their market value rounded down to $0.50');
    expect(G.eachNote(2, 1, 5, 'up')).toBe('Each card gets its own market value rounded up to $5: 2 cards · 1 has no market value and stays as it is');
    expect(G.eachNote(3, 0, 1, 'down')).toBe('Each card gets its own market value rounded down to $1: 3 cards');
  });
});
