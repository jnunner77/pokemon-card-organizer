import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Caller } from '#application/access.ts';
import { securityRoutes, type SecurityRouteDeps } from '#presentation/admin/security-routes.ts';
import { serve } from '../fixtures.ts';

async function setUp(over: Partial<SecurityRouteDeps> = {}) {
  const asked: unknown[] = [];
  const routes = securityRoutes({
    identify: (req) => {
      const role = req.headers['x-role'];
      return role === 'viewer' || role === 'admin' ? ({ name: 'justin', role } satisfies Caller) : null;
    },
    security: { summary: () => ({ bans: [] }) },
    searchLogs: { execute: (q) => (asked.push(q), { entries: [], files: [] }) },
    unblockAddress: { execute: (input) => (asked.push(input), { unblocked: true }) },
    ...over,
  });
  return { base: await serve(routes.handle), asked };
}
const as = (role: string, method = 'GET'): RequestInit => ({ method, headers: { 'X-Role': role } });

describe('Administration → Security routes', () => {
  it('show the limits, blocks and recent events to administrators', async () => {
    const { base, asked } = await setUp();
    const r = await fetch(`${base}/admin/security`, as('admin'));
    assert.deepEqual([r.status, await r.json()], [200, { enabled: true, bans: [], events: [] }]);
    assert.deepEqual(asked, [{ cat: 'security', limit: 100 }]);
  });

  it('say so when there are no rate limits', async () => {
    const { base } = await setUp({ security: null });
    assert.deepEqual(await (await fetch(`${base}/admin/security`, as('admin'))).json(), { enabled: false, events: [] });
  });

  it('unblock an address', async () => {
    const { base, asked } = await setUp();
    const r = await fetch(`${base}/admin/security/bans/203.0.113.9`, as('admin', 'DELETE'));
    assert.deepEqual([r.status, await r.json()], [200, { unblocked: true }]);
    assert.deepEqual(asked, [{ actor: 'justin', ip: '203.0.113.9' }]);
  });

  it('are for administrators only', async () => {
    const { base, asked } = await setUp();
    assert.equal((await fetch(`${base}/admin/security`)).status, 401);
    assert.equal((await fetch(`${base}/admin/security/bans/x`, as('viewer', 'DELETE'))).status, 403);
    assert.deepEqual(asked, []);
  });
});
