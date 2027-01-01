import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/closed.js is the script of the sign-in page shown past the monthly traffic limit; load it with a fake page.

interface Answer {
  readonly ok: boolean;
  readonly body: { readonly status?: string; readonly error?: string };
}
const SIGNED_IN: Answer = { ok: true, body: { status: 'ok' } };

/**
 * The page with its script run. `base` is the <base> of a page at a nested address, `signedInAt`
 * what an earlier load left in sessionStorage, and `answers` what the server says, in turn.
 */
function load({ base = null, signedInAt = null, answers = [] }: { base?: string | null; signedInAt?: number | null; answers?: Answer[] } = {}) {
  const went: string[] = [], sent: { url: string; body: unknown }[] = [], focused: string[] = [];
  const stored = new Map<string, string>(signedInAt === null ? [] : [['binder-signed-in-while-closed', String(signedInAt)]]);
  let submit: ((e: { preventDefault(): void }) => Promise<void>) | undefined;
  const button = { disabled: false }, msg = { textContent: '' };
  const field = (name: string, value = '') => ({ value, readOnly: false, focus: () => void focused.push(name) });
  const fields = { username: field('username', 'ann'), password: field('password', 'temporary one'), new: field('new'), again: field('again') };
  const change = { hidden: true, disabled: true };
  vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/closed.js'), 'utf8'), {
    document: {
      querySelector: (what: string) => (what === 'form' ? { elements: fields, querySelector: (w: string) => (w === 'button' ? button : msg), addEventListener: (_: string, fn: typeof submit) => (submit = fn) } : base === null ? null : { href: base }),
      getElementById: () => change,
    },
    sessionStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: unknown) => void stored.set(k, String(v)), removeItem: (k: string) => void stored.delete(k) },
    location: { reload: () => went.push('reload'), replace: (url: string) => went.push(url) },
    fetch: async (url: string, init: { body: string }) => {
      sent.push({ url, body: JSON.parse(init.body) });
      const answer = answers.shift() ?? SIGNED_IN;
      return { ok: answer.ok, json: async () => answer.body };
    },
  });
  const send = async () => void (await submit?.({ preventDefault() {} }));
  return { send, went, sent, focused, stored, button, msg, fields, change };
}

describe('the sign-in page past the traffic limit', () => {
  it('signs in, and reloads the page it was shown for', async () => {
    const p = load();
    await p.send();
    expect(p.sent).toEqual([{ url: 'api/auth/login', body: { username: 'ann', password: 'temporary one' } }]);
    expect(p.went).toEqual(['reload']);
  });

  it('goes to the app from a nested address, which has no page of its own', async () => {
    const p = load({ base: 'http://example.org/binder/' });
    await p.send();
    expect(p.went).toEqual(['http://example.org/binder/']);
  });

  it('asks for a new password when the old one is temporary, and saves it', async () => {
    const p = load({ answers: [{ ok: true, body: { status: 'change' } }] });
    await p.send();
    expect([p.change.hidden, p.change.disabled, p.fields.username.readOnly, p.fields.password.readOnly, p.button.disabled]).toEqual([false, false, true, true, false]);
    expect(p.focused).toEqual(['new']);
    expect(p.msg.textContent).toBe('Choose a new password to continue.');
    expect(p.went).toEqual([]);
    p.fields.new.value = p.fields.again.value = 'chosen password 9';
    await p.send();
    expect(p.sent[1]).toEqual({ url: 'api/auth/password', body: { username: 'ann', currentPassword: 'temporary one', newPassword: 'chosen password 9' } });
    expect(p.went).toEqual(['reload']);
  });

  it("sends nothing while the two new passwords don't match", async () => {
    const p = load({ answers: [{ ok: true, body: { status: 'change' } }] });
    await p.send();
    p.fields.new.value = 'chosen password 9';
    p.fields.again.value = 'chosen password 8';
    await p.send();
    expect(p.msg.textContent).toBe("The two passwords don't match.");
    expect(p.sent.length).toBe(1);
    expect(p.went).toEqual([]);
  });

  it("shows the server's refusal and lets it be tried again", async () => {
    const p = load({ answers: [{ ok: false, body: { error: 'Wrong username or password.' } }] });
    await p.send();
    expect([p.msg.textContent, p.button.disabled, p.went.length]).toEqual(['Wrong username or password.', false, 0]);
  });

  it('tells someone who has just signed in and is still here that only administrators can use it', async () => {
    const first = load();
    await first.send();
    // The reload brings the same page back to anyone but an administrator.
    const again = load({ signedInAt: Number(first.stored.get('binder-signed-in-while-closed')) });
    expect(again.msg.textContent).toBe("You're signed in, but only administrators can use this for now.");
    expect(again.stored.size).toBe(0);
  });

  it('says nothing of the sort on a first visit, or long after signing in', () => {
    expect(load().msg.textContent).toBe('');
    expect(load({ signedInAt: Date.now() - 120_000 }).msg.textContent).toBe('');
  });
});
