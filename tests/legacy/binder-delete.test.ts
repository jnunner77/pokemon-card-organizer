import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

// public/binder-delete.js is a plain browser script; load it the way the page does.
type Say = { count: number; plain: boolean; question: string; button: string };
const sandbox = { window: {} as { BinderDelete: { confirmation: (name: string, cards: { placeholder?: boolean }[]) => Say } } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../public/binder-delete.js'), 'utf8'), sandbox);
const { confirmation } = sandbox.window.BinderDelete;

describe('confirming a binder deletion', () => {
  it('asks only once for an empty binder', () => {
    expect(confirmation('IR', [])).toEqual({ count: 0, plain: true, question: 'Delete IR?', button: 'Delete' });
  });

  it('says one card in the singular, with no placeholder note without placeholders', () => {
    const r = confirmation('IR', [{}]);
    expect(r).toMatchObject({ count: 1, plain: false, button: 'Delete 1 card' });
    expect(r.question).toMatch(/^Delete IR and its 1 card\? Their price history and photos go too; sold and traded cards stay in Sales\. This can't be undone\.$/);
  });

  it('counts cards and the placeholders among them', () => {
    const r = confirmation('IR', [{}, { placeholder: true }, { placeholder: true }, {}]);
    expect(r.button).toBe('Delete 4 cards');
    expect(r.question).toContain('and its 4 cards (2 placeholders)?');
    expect(confirmation('IR', [{}, { placeholder: true }]).question).toContain('its 2 cards (1 placeholder)?');
  });

  it('handles a binder of only placeholders', () => {
    const r = confirmation('Master', [{ placeholder: true }]);
    expect(r.question).toContain('and its 1 card (1 placeholder)?');
    expect(r.button).toBe('Delete 1 card');
  });
});
