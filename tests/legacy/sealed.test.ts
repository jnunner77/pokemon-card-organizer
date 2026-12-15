import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

// public/sealed.js is a plain browser script; load it the way the page does.
type Item = Record<string, unknown>;
interface Sealed {
  TYPES: { value: string; label: string }[];
  CARD_ONLY: string[];
  isSealed(c?: Item): boolean;
  typeLabel(t?: string): string;
  typeOf(text: unknown): string | null;
  ref(p?: Item): string;
  parseRef(text: unknown): { groupId: number; productId: number } | null;
  pricingFor(p: Item, at: string): Item;
  newItems(o: Item): Item[];
}
const sandbox = { window: {} as { BinderSealed: Sealed } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../public/sealed.js'), 'utf8'), sandbox);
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

  it('know which fields only cards have, and what is sealed', () => {
    expect(S.CARD_ONLY).toEqual(['setCode', 'number', 'rarity', 'variant', 'condition', 'grader', 'grade', 'artist']);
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
