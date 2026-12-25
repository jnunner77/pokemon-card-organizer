import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/sealed.js is a plain browser script; load it the way the page does.
type Item = Record<string, unknown>;
interface Sealed {
  TYPES: { value: string; label: string }[];
  isSealed(c?: Item): boolean;
  typeLabel(t?: string): string;
  typeOf(text: unknown): string | null;
  ref(p?: Item): string;
  parseRef(text: unknown): { groupId: number; productId: number } | null;
  pricingFor(p: Item, at: string): Item;
  newItems(o: Item): Item[];
  pcQuery(c: Item): string;
  pcRef(p?: Item): string;
  parsePcRef(text: unknown): string | null;
  pcPairFor(id: string, at: string): Item;
  openSearchPath(lang: string, q: unknown): string | null;
  nameQuery(name: unknown): string;
  pricePath(lang: string, p: Item): string;
  priceText(answer: unknown, productId: number): string;
  resultLine(p: Item, open: boolean): string;
  gatheringNote(indexed?: Item): string;
}
const sandbox = { window: {} as { BinderSealed: Sealed } };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/sealed.js'), 'utf8'), sandbox);
const S = sandbox.window.BinderSealed;

describe('sealed product types', () => {
  it('are the six the server knows, with labels', () => {
    expect(S.TYPES.map((t) => t.value)).toEqual(['booster-box', 'etb', 'pack', 'tin', 'collection-box', 'other']);
    expect(S.typeLabel('etb')).toBe('Elite Trainer Box');
    expect(S.typeLabel('pack')).toBe('Booster pack');
    expect(S.typeLabel(undefined)).toBe('Other');
  });

  it('are read from what a person writes, and unknown text is nothing', () => {
    for (const [text, value] of [['ETB', 'etb'], ['Elite Trainer Box', 'etb'], ['booster-box', 'booster-box'], ['Booster box', 'booster-box'], ['Booster pack', 'pack'], ['pack', 'pack'], [' TIN ', 'tin'], ['Collection box', 'collection-box'], ['Other', 'other']])
      expect(S.typeOf(text), String(text)).toBe(value);
    expect(S.typeOf('crate')).toBeNull();
    expect(S.typeOf('')).toBeNull();
    expect(S.typeOf(undefined)).toBeNull();
  });

  it('know what is sealed', () => {
    expect(S.isSealed({ kind: 'sealed' })).toBe(true);
    expect(S.isSealed({ kind: 'card' })).toBe(false);
    expect(S.isSealed({})).toBe(false);
    expect(S.isSealed(undefined)).toBe(false);
  });
});

describe('a sealed item and its TCGplayer product', () => {
  it('is written as set/product and read back', () => {
    expect(S.ref({ source: 'tcgplayer', id: '609716', groupId: 23821 })).toBe('23821/609716');
    expect(S.ref({ source: 'pricecharting', id: 'x', groupId: 1 })).toBe('');
    expect(S.ref({ source: 'tcgplayer', id: '5' })).toBe('');
    expect(S.ref(undefined)).toBe('');
    expect(S.parseRef('23821/609716')).toEqual({ groupId: 23821, productId: 609716 });
    expect(S.parseRef(' 23821 / 609716 ')).toEqual({ groupId: 23821, productId: 609716 });
    for (const bad of ['', '23821', 'a/b', '1/2/3', '1/', null]) expect(S.parseRef(bad), String(bad)).toBeNull();
  });
});

describe('new sealed items', () => {
  let n = 0;
  const base = {
    product: { productId: 609716, name: 'Surging Sparks Booster Box', url: '' },
    set: { id: 23821, set: 'Surging Sparks', released: '2024-11-08' },
    lang: 'en',
    type: 'booster-box',
    paid: 120,
    date: '2026-10-03',
    owner: 'Megan',
    binderId: 'case1',
    count: 2,
    at: '2026-10-03T12:00:00.000Z',
    rid: () => `p${++n}`,
  };

  it('are one per item, each with its own paid entry, in the case and linked to the product', () => {
    const items = S.newItems(base);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      name: 'Surging Sparks Booster Box',
      set: 'Surging Sparks',
      language: 'English',
      kind: 'sealed',
      sealedType: 'booster-box',
      owner: 'Megan',
      status: 'binder',
      binderId: 'case1',
      page: null,
      slot: null,
      released: '2024-11-08',
      pricing: { source: 'tcgplayer', id: '609716', groupId: 23821, url: 'https://www.tcgplayer.com/product/609716', linkedBy: 'user', linkedAt: base.at },
    });
    expect(items[0]?.prices).toEqual([{ id: expect.any(String), at: base.at, type: 'paid', amount: 120, currency: 'CAD', date: '2026-10-03', where: '', note: '' }]);
    const ids = items.map((i) => (i.prices as { id: string }[])[0]?.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('have no paid entry when nothing was paid, are Japanese when asked, and are 1 to 10', () => {
    expect(S.newItems({ ...base, paid: null, count: 1 })[0]?.prices).toEqual([]);
    expect(S.newItems({ ...base, lang: 'ja', count: 1 })[0]?.language).toBe('Japanese');
    expect(S.newItems({ ...base, count: 0 })).toHaveLength(1);
    expect(S.newItems({ ...base, count: 99 })).toHaveLength(10);
    expect(S.newItems({ ...base, count: 'x' })).toHaveLength(1);
  });
});

describe("a sealed item's PriceCharting product", () => {
  it("searches by name, adding the set when the name lacks it, and Japanese for Japanese items", () => {
    expect(S.pcQuery({ name: 'Surging Sparks Booster Box', set: 'Surging Sparks' })).toBe('Surging Sparks Booster Box');
    expect(S.pcQuery({ name: 'Booster Box', set: 'Surging Sparks' })).toBe('Surging Sparks Booster Box');
    expect(S.pcQuery({ name: 'Booster  Box', set: 'Stellar Miracle', language: 'Japanese' })).toBe('Stellar Miracle Booster Box Japanese');
    expect(S.pcQuery({ name: 'Elite Trainer Box' })).toBe('Elite Trainer Box');
  });

  it('is one id in a CSV cell, read back', () => {
    expect(S.pcRef({})).toBe('');
    expect(S.pcRef({ pair: { source: 'pricecharting', id: '7001', off: true } })).toBe('');
    expect(S.pcRef({ pair: { source: 'tcgplayer', id: '7001' } })).toBe('');
    expect(S.pcRef({ pair: { source: 'pricecharting', id: '7001' } })).toBe('7001');
    expect(S.parsePcRef('7001')).toBe('7001');
    expect(S.parsePcRef(' 7001 ')).toBe('7001');
    for (const bad of ['', 'abc', '12a', '1234567890123', '1/2', null]) expect(S.parsePcRef(bad), String(bad)).toBeNull();
  });

  it('makes the pair for an id, named by the first update', () => {
    expect(S.pcPairFor('7001', '2026-10-03T00:00:00Z')).toEqual({
      source: 'pricecharting', id: '7001', url: 'https://www.pricecharting.com/game/7001', title: '', set: '', linkedBy: 'user', linkedAt: '2026-10-03T00:00:00Z',
    });
  });
});

describe('the open search in Add sealed', () => {
  const set = { id: 24955, set: 'Flowing Fists', released: '2027-02-06' };

  it('needs 2 characters of the name and sends them trimmed', () => {
    expect(S.openSearchPath('en', ' a ')).toBeNull();
    expect(S.openSearchPath('en', '')).toBeNull();
    expect(S.openSearchPath('ja', ' greninja box ')).toBe('api/sealed/search?lang=ja&q=greninja%20box');
  });

  it("cuts a long product name to the 80 characters the set's route accepts, at a word", () => {
    const long = 'Pokemon TCG: Mega Evolution Ascended Heroes Greninja ex Premium Collection Box Special Edition';
    const q = S.nameQuery(long);
    expect(q.length).toBeLessThanOrEqual(80);
    expect(long.startsWith(q)).toBe(true);
    expect(long[q.length]).toBe(' ');
    expect(S.nameQuery('Booster Box')).toBe('Booster Box');
    expect(S.nameQuery('x'.repeat(100))).toBe('x'.repeat(80));
    expect(S.pricePath('en', { name: long, set })).toBe(`api/sealed/products?lang=en&set=24955&q=${encodeURIComponent(q)}`);
  });

  it("reads the picked product's price from its set's answer", () => {
    const answer = { products: [{ productId: 1, usd: 12.5 }, { productId: 2, usd: null }] };
    expect(S.priceText(answer, 1)).toBe('TCGplayer market price US$12.50');
    expect(S.priceText(answer, 2)).toBe('no price yet');
    expect(S.priceText(answer, 3)).toBe('');
    expect(S.priceText(undefined, 3)).toBe('');
  });

  it('shows the set in an open result and the price in a set result', () => {
    const p = { type: 'etb', usd: 40, set };
    expect(S.resultLine(p, true)).toBe('Elite Trainer Box · Flowing Fists · 2027');
    expect(S.resultLine({ ...p, set: { ...set, released: null } }, true)).toBe('Elite Trainer Box · Flowing Fists');
    expect(S.resultLine(p, false)).toBe('Elite Trainer Box · US$40.00');
    expect(S.resultLine({ ...p, usd: null }, false)).toBe('Elite Trainer Box · no price yet');
  });

  it('says how far the first build is until it is ready', () => {
    expect(S.gatheringNote({ ready: true, done: 1, total: 1 })).toBe('');
    expect(S.gatheringNote({ ready: false, done: 120, total: 230 })).toContain('120 of 230 sets');
    expect(S.gatheringNote({ ready: false, done: 0, total: 0 })).toContain('still being gathered');
  });
});
