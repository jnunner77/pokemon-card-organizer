import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Caller } from '#application/access.ts';
import { gate } from '#presentation/http/pipeline/gate.ts';

const viewer: Caller = { name: 'v', role: 'viewer' };
const admin: Caller = { name: 'a', role: 'admin' };
const kind = (method: string, path: string, caller: Caller | null) => {
  const d = gate(method, path, caller);
  return d.kind === 'redirect' ? d.to : d.kind === 'refused' ? d.failure.status : 'pass';
};

describe('the sign-in gate', () => {
  it('lets anyone load the sign-in and guest pages and what they need', () => {
    for (const path of ['/login.html', '/login.js', '/LOGIN.HTML', '/styles.css', '/icon.svg', '/fonts/archivo/wdth.css', '/guest.html', '/guest.js', '/search.js', '/back.js', '/api/health', '/API/Auth/Login', '/api/auth/me', '/api/auth/logout', '/api/auth/password', '/api/auth/setup', '/api/guest/cards']) {
      assert.equal(kind('GET', path, null), 'pass', path);
    }
  });

  it('sends signed-out visitors of a page to sign in, and non-administrators from Administration', () => {
    for (const path of ['/', '/index.html', '/admin.html', '/Admin.HTML']) assert.equal(kind('GET', path, null), 'login.html', path);
    assert.equal(kind('GET', '/admin.html', viewer), './');
    assert.equal(kind('GET', '/admin.html', admin), 'pass');
    assert.equal(kind('GET', '/', viewer), 'pass');
    assert.equal(kind('HEAD', '/', null), 'pass');
  });

  it('refuses signed-out requests for the API and photos, whatever the case', () => {
    for (const path of ['/api/', '/api/data', '/API/Data', '/api/health/', '/blob/x', '/BLOB/x']) assert.equal(kind('GET', path, null), 401, path);
    assert.equal(kind('PUT', '/api/docs', viewer), 'pass');
    for (const path of ['/api', '/apix', '/blob', '/app.js']) assert.equal(kind('GET', path, null), 'pass', path);
  });
});
