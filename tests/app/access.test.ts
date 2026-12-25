import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/access.js is a plain browser script; load it the way the page does.
interface BinderAccess {
  canEdit(me: unknown): boolean;
  lastPage(me: unknown, pages: number): number;
  pageFor(me: unknown, page: number, pages: number): number;
  retryIn(tries: number, retryAfter?: number): number;
  refusal(me: unknown): string;
}
const sandbox = { window: {} as { BinderAccess: BinderAccess } };
const pub = path.join(import.meta.dirname, '../../public');
vm.runInNewContext(fs.readFileSync(path.join(pub, 'access.js'), 'utf8'), sandbox);
const A = sandbox.window.BinderAccess;

describe('who may change the ledger in the page', () => {
  it('keeps view-only people, and anyone not yet known, from changing it', () => {
    expect(A.canEdit(null)).toBe(false);
    expect(A.canEdit(undefined)).toBe(false);
    expect(A.canEdit({ authEnabled: true, user: { role: 'viewer' } })).toBe(false);
  });

  it('lets editors and administrators change it, and everyone with sign-in off', () => {
    expect(A.canEdit({ authEnabled: true, user: { role: 'editor' } })).toBe(true);
    expect(A.canEdit({ authEnabled: true, user: { role: 'admin' } })).toBe(true);
    expect(A.canEdit({ authEnabled: false, user: null })).toBe(true);
  });

  const viewer = { authEnabled: true, user: { role: 'viewer' } };
  const editor = { authEnabled: true, user: { role: 'editor' } };
  const signInOff = { authEnabled: false, user: null };

  it('turns past the last page only for those who may add to it', () => {
    expect(A.lastPage(viewer, 3)).toBe(3);
    expect(A.lastPage(editor, 3)).toBe(4);
    expect(A.lastPage(signInOff, 3)).toBe(4);
    expect(A.lastPage(null, 3)).toBe(3);
  });

  it('brings a view-only person back from the empty page, and leaves the page while unknown', () => {
    expect(A.pageFor(viewer, 4, 3)).toBe(3);
    expect(A.pageFor(viewer, 2, 3)).toBe(2);
    expect(A.pageFor(editor, 4, 3)).toBe(4);
    expect(A.pageFor(signInOff, 4, 3)).toBe(4);
    expect(A.pageFor(null, 4, 3)).toBe(4);
  });

  it('asks again after 2s, then 4s, never more than 30s unless the server asks for longer', () => {
    expect(A.retryIn(0)).toBe(2000);
    expect(A.retryIn(1)).toBe(4000);
    expect(A.retryIn(10)).toBe(30000);
    expect(A.retryIn(0, 60)).toBe(60000);
    expect(A.retryIn(3, 1)).toBe(16000);
  });

  it('says whether someone is view-only or not yet known', () => {
    expect(A.refusal(viewer)).toBe('You have view-only access.');
    expect(A.refusal(null)).toBe('Still checking what your account may change. Try again in a moment.');
  });

  it('keeps the editing buttons hidden until the page knows who is looking', () => {
    const html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
    const ids = ['btnAdd', 'btnAddSealed', 'btnImport', 'btnCsvImport', 'btnBulkBuy', 'btnScanCards', 'btnSortBinder', 'btnBinderSettings', 'vArrange'];
    for (const id of ids) {
      expect(html).toMatch(new RegExp(`<button[^>]*id="${id}"[^>]* hidden[ >]`));
    }
    expect(html.indexOf('src="access.js"')).toBeGreaterThan(-1);
    expect(html.indexOf('src="access.js"')).toBeLessThan(html.indexOf('src="app.js"'));
  });
});
