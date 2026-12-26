import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/condition.js is a plain browser script; load it the way the page does.
type Card = { condition?: string; grader?: string };
type Price = { amount: number; auto?: boolean };
type Settings = { scaleByCondition?: boolean | null; usdToCad?: number };
type Rules = { scales: (s?: Settings) => boolean; factor: (c: Card, s?: Settings) => number; adjust: (c: Card, p: Price, s?: Settings) => number | null };
const sandbox = { window: {} as { BinderCondition: Rules } };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/condition.js'), 'utf8'), sandbox);
const { scales, factor, adjust } = sandbox.window.BinderCondition;

describe("a card's condition and its value", () => {
  it('takes the upper end of each range of the near-mint price', () => {
    expect(['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'].map((condition) => factor({ condition }))).toEqual([1, 0.85, 0.6, 0.35, 0.15]);
  });

  it('counts a blank or unknown condition, and any graded card, as the full price', () => {
    expect(factor({})).toBe(1);
    expect(factor({ condition: 'Mint-ish' })).toBe(1);
    expect(factor({ condition: 'Heavily Played', grader: 'PSA' })).toBe(1);
    expect(factor({ condition: 'Heavily Played', grader: 'Raw' })).toBe(0.35);
  });

  it('adjusts automatic prices to the cent, and leaves prices the person logged alone', () => {
    expect(adjust({ condition: 'Lightly Played' }, { amount: 2.85, auto: true })).toBe(2.42);
    expect(adjust({ condition: 'Damaged' }, { amount: 100, auto: true })).toBe(15);
    expect(adjust({ condition: 'Lightly Played' }, { amount: 2.85 })).toBe(2.85);
    expect(adjust({ condition: 'Lightly Played' }, undefined as unknown as Price)).toBeNull();
  });

  it('scales unless the settings say false', () => {
    expect([undefined, {}, { scaleByCondition: null }, { scaleByCondition: true }, { scaleByCondition: false }].map((s) => scales(s))).toEqual([true, true, true, true, false]);
  });

  it('counts every card in full when the scaling is off', () => {
    const off = { scaleByCondition: false };
    expect(['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'].map((condition) => factor({ condition }, off))).toEqual([1, 1, 1, 1, 1]);
    expect(adjust({ condition: 'Damaged' }, { amount: 100, auto: true }, off)).toBe(100);
    expect(adjust({ condition: 'Lightly Played' }, { amount: 2.85 }, off)).toBe(2.85);
    expect(adjust({ condition: 'Heavily Played', grader: 'PSA' }, { amount: 40, auto: true }, off)).toBe(40);
  });
});
