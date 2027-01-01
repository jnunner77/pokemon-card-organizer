import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/closed.js is the script of the sign-in page shown past the monthly traffic limit; load it with a fake page.

/** Sign in on the page, and say where it goes next. `base` is the <base> of a page at a nested address. */
async function signIn(base: string | null) {
  const went: string[] = [];
  let submit: ((e: { preventDefault(): void }) => Promise<void>) | undefined;
  const button = { disabled: false }, msg = { textContent: '' };
  const form = {
    elements: { username: { value: 'ann' }, password: { value: 'a password' }, new: { value: '' } },
    querySelector: (what: string) => (what === 'button' ? button : msg),
    addEventListener: (_name: string, fn: typeof submit) => (submit = fn),
  };
  vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/closed.js'), 'utf8'), {
    document: {
      querySelector: (what: string) => (what === 'form' ? form : base === null ? null : { href: base }),
      getElementById: () => ({ disabled: true }),
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: { reload: () => went.push('reload'), replace: (url: string) => went.push(url) },
    fetch: async () => ({ ok: true, json: async () => ({ status: 'ok' }) }),
  });
  await submit?.({ preventDefault() {} });
  return went;
}

describe('the sign-in page past the traffic limit', () => {
  it('reloads the page it was shown for', async () => {
    expect(await signIn(null)).toEqual(['reload']);
  });

  it('goes to the app from a nested address, which has no page of its own', async () => {
    expect(await signIn('http://example.org/binder/')).toEqual(['http://example.org/binder/']);
  });
});
