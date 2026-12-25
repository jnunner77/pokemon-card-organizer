import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/pickall.js is a plain browser script; load it the way the page does.
type Btn = { scope: string; ids: string[]; on: boolean; label: string };
type Opts = { paged: boolean; pageIds?: string[]; binderIds?: string[]; pick?: Set<string> | string[] };
const sandbox = { window: {} as { BinderPickAll: { buttons: (o: Opts) => Btn[]; offPage: (p: Set<string> | string[], ids: string[]) => number } } };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/pickall.js'), 'utf8'), sandbox);
const { buttons, offPage } = sandbox.window.BinderPickAll;
const labels = (o: Opts) => buttons(o).map((b) => `${b.scope}:${b.label}`);

describe('the selection bar buttons', () => {
  it('offers one Select all over what is shown outside a binder page view', () => {
    const [b] = buttons({ paged: false, pageIds: ['a', 'b'], pick: new Set<string>() });
    expect(b).toEqual({ scope: 'all', ids: ['a', 'b'], on: false, label: 'Select all' });
    expect(labels({ paged: false, pageIds: ['a', 'b'], pick: new Set(['a', 'b']) })).toEqual(['all:Clear all']);
  });

  it('is not on when nothing is shown', () => {
    expect(buttons({ paged: false, pageIds: [], pick: new Set<string>() })[0].on).toBe(false);
    expect(buttons({ paged: false, pick: [] })[0].ids).toEqual([]);
  });

  it('offers page and binder when the binder spans pages', () => {
    const o = { paged: true, pageIds: ['a', 'b'], binderIds: ['a', 'b', 'c', 'd'], pick: new Set<string>() };
    const bs = buttons(o);
    expect(bs.map((b) => b.scope)).toEqual(['page', 'binder']);
    expect(bs[0].ids).toEqual(['a', 'b']);
    expect(bs[1].ids).toEqual(['a', 'b', 'c', 'd']);
    expect(labels(o)).toEqual(['page:Select page', 'binder:Select binder']);
  });

  it('flips the labels independently', () => {
    const base = { paged: true, pageIds: ['a', 'b'], binderIds: ['a', 'b', 'c'] };
    expect(labels({ ...base, pick: new Set(['a', 'b']) })).toEqual(['page:Clear page', 'binder:Select binder']);
    expect(labels({ ...base, pick: ['a', 'b', 'c'] })).toEqual(['page:Clear page', 'binder:Clear binder']);
    expect(labels({ ...base, pick: new Set(['a']) })).toEqual(['page:Select page', 'binder:Select binder']);
  });

  it('offers a single Select all when the whole binder is on the page', () => {
    const o = { paged: true, pageIds: ['a', 'b'], binderIds: ['b', 'a'], pick: new Set<string>() };
    expect(buttons(o)).toEqual([{ scope: 'all', ids: ['b', 'a'], on: false, label: 'Select all' }]);
    expect(labels({ ...o, pick: new Set(['a', 'b']) })).toEqual(['all:Clear all']);
  });

  it('offers only Select binder when the current page is empty', () => {
    expect(labels({ paged: true, pageIds: [], binderIds: ['a', 'b'], pick: new Set<string>() })).toEqual(['binder:Select binder']);
  });

  it('offers a single empty Select all for an empty binder', () => {
    const bs = buttons({ paged: true, pageIds: [], binderIds: [], pick: new Set<string>() });
    expect(bs).toEqual([{ scope: 'all', ids: [], on: false, label: 'Select all' }]);
  });
});

describe('selected cards on other pages', () => {
  it('counts only the selected cards that are not on the page', () => {
    expect(offPage(new Set(['a', 'c', 'd']), ['a', 'b'])).toBe(2);
    expect(offPage(['a', 'b'], ['a', 'b'])).toBe(0);
    expect(offPage(new Set<string>(), ['a'])).toBe(0);
  });
});
