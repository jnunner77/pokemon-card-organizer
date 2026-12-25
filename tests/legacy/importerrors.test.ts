import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

// public/importerrors.js is a plain browser script; load it the way the page does.
type Problem = { code?: string; message?: string; cause?: { message?: string } } | null;
const sandbox = { window: {} as { BinderImportErrors: { text(e: Problem): string; stopText(e: Problem): string } } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../public/importerrors.js'), 'utf8'), sandbox);
const E = sandbox.window.BinderImportErrors;

// [error, what a row says, what the stopped import says]
const cases: [Problem, string, string][] = [
  [{ code: 'unavailable', message: "Couldn't reach the server" }, 'the connection dropped. Import this row again.', 'the connection dropped. Import the remaining rows again.'],
  [{ code: 'forbidden', message: 'You have view-only access.' }, 'you have view-only access. Ask an administrator if you need to make changes.', 'you have view-only access. Ask an administrator if you need to make changes.'],
  [{ code: 'not_granted', message: 'Please sign in' }, 'you were signed out. Sign in and import this row again.', 'you were signed out. Sign in and import the remaining rows again.'],
  [{ code: 'signin' }, 'you were signed out. Sign in and import this row again.', 'you were signed out. Sign in and import the remaining rows again.'],
  [{ code: 'blocked' }, 'access from your network is temporarily blocked. Import this row again later.', 'access from your network is temporarily blocked. Import the remaining rows again later.'],
  [{ code: 'save_failed' }, 'the ledger is full: the server has no room to save. Make room, then import this row again.', 'the ledger is full: the server has no room to save. Make room, then import the remaining rows again.'],
  [{ code: 'quota_exceeded' }, 'the ledger is full: the server has no room to save. Make room, then import this row again.', 'the ledger is full: the server has no room to save. Make room, then import the remaining rows again.'],
  [{ code: 'binder' }, "its new binder couldn't be created. Import this row again.", "its new binder couldn't be created. Import the remaining rows again."],
  [{ code: 'binder', cause: { message: 'That name is too long.' } }, "its new binder couldn't be created (That name is too long). Import this row again.", "its new binder couldn't be created (That name is too long). Import the remaining rows again."],
  [null, 'something went wrong. Import this row again.', 'something went wrong. Import the remaining rows again.'],
];

describe('what the CSV import says about an error', () => {
  it('words each case for a row and for the whole import', () => {
    for (const [error, row, stopped] of cases) {
      expect(E.text(error)).toBe(`Not saved: ${row}`);
      expect(E.stopText(error)).toBe(`The import stopped: ${stopped}`);
    }
  });

  it("shows the server's reason for anything else", () => {
    const taken = { code: 'conflict', message: 'That pocket already holds Pikachu.' };
    expect(E.text(taken)).toBe('Not saved. That pocket already holds Pikachu.');
    expect(E.stopText(taken)).toBe('The import stopped: That pocket already holds Pikachu.');
    expect(E.text({ code: 'invalid_argument', message: 'name is too long' })).toBe('Not saved. name is too long');
  });

  it('says the connection dropped only when the server could not be reached', () => {
    for (const code of ['invalid_argument', 'conflict', 'forbidden', 'not_granted', 'blocked', 'save_failed', 'binder', 'rate_limited']) {
      expect(E.text({ code, message: 'x' })).not.toContain('connection dropped');
    }
  });
});
