import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

// public/owner.js is a plain browser script; load it the way the page does.
type Owner = { dotOf: (o: unknown) => string; dotTitle: (o: unknown) => string; ownerLabel: (o: unknown) => string;
  plan: (cards: ({ id: string; owner?: string } | undefined)[], owner: string) => { owner: string; change: string[]; same: number };
  ask: (p: { owner: string; change: string[]; same: number }) => string;
};
const sandbox = { window: {} as { BinderOwner: Owner } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../public/owner.js'), 'utf8'), sandbox);
const { dotOf, dotTitle, ownerLabel, plan, ask } = sandbox.window.BinderOwner;

describe('dotOf', () => {
  it.each([
    ['Justin', 'red'], ['Maiya', 'green'], ['Both', 'half'],
    [' justin ', 'red'], ['MAIYA', 'green'], ['both', 'half'],
    ['Megan', ''], ['', ''], [undefined, ''], [null, ''], [42, ''],
    ['constructor', ''], ['toString', ''], ['Sam', ''],
  ])('%j -> %j', (owner, dot) => expect(dotOf(owner)).toBe(dot));
});

describe('dotTitle', () => {
  it.each([
    ['Justin', "Justin's card"], ['maiya', "Maiya's card"], ['Both', "Megan and Justin's card"],
    ['Megan', ''], ['', ''], ['constructor', ''],
  ])('%j -> %j', (owner, title) => expect(dotTitle(owner)).toBe(title));
});

describe('ownerLabel', () => {
  it.each([
    ['Megan', "Megan's"], ['Both', "Megan and Justin's"], ['Justin', "Justin's"], ['Maiya', "Maiya's"],
    ['', ''], [undefined, ''], ['constructor', ''],
  ])('%j -> %j', (owner, label) => expect(ownerLabel(owner)).toBe(label));
});

describe('plan', () => {
  it('skips cards that already have the owner, treating a missing owner as not set', () => {
    const cards = [{ id: 'a' }, { id: 'b', owner: 'Justin' }, undefined, { id: 'c', owner: 'Maiya' }];
    expect(plan(cards, 'Justin')).toEqual({ owner: 'Justin', change: ['a', 'c'], same: 1 });
    expect(plan(cards, '')).toEqual({ owner: '', change: ['b', 'c'], same: 1 });
  });
});

describe('ask', () => {
  const cards = (n: number, owner?: string) => Array.from({ length: n }, (_, i) => ({ id: `x${i}`, owner }));
  it('asks nothing for none or one card', () => {
    expect(ask(plan([], 'Justin'))).toBe('');
    expect(ask(plan(cards(1), 'Justin'))).toBe('');
  });
  it('asks with the count and owner', () => {
    expect(ask(plan(cards(3), 'Justin'))).toBe('Set the owner of 3 cards to Justin?');
    expect(ask(plan(cards(2, 'Justin'), ''))).toBe('Set the owner of 2 cards to Not set?');
  });
  it('says how many already have it', () => {
    expect(ask(plan([...cards(2), { id: 'y', owner: 'Both' }], 'Both'))).toBe('Set the owner of 2 cards to Both? 1 already is.');
    expect(ask(plan([...cards(2), { id: 'y', owner: 'Both' }, { id: 'z', owner: 'Both' }], 'Both'))).toBe('Set the owner of 2 cards to Both? 2 already are.');
  });
});
