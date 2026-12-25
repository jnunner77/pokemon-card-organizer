import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

// public/access.js is a plain browser script; load it the way the page does.
interface BinderAccess {
  canEdit(me: unknown): boolean;
}
const sandbox = { window: {} as { BinderAccess: BinderAccess } };
const pub = path.join(__dirname, '../../public');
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
