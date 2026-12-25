import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Caller } from '#application/access.ts';
import type { RebuildError } from '#application/pricing/rebuild-past-prices.ts';
import { err, ok } from '#shared/result.ts';
import { type PriceRunRouteDeps, priceRunRoutes } from '#presentation/pricing/run-routes.ts';
import { json, serve } from '../fixtures.ts';

const ROLES = ['viewer', 'editor', 'admin'] as const;

/** Routes over use cases that record what they were asked; the caller comes from the X-Role header. */
async function setUp({ off = false, failure }: { off?: boolean; failure?: RebuildError } = {}) {
  const asked: unknown[] = [];
  const answer = <T>(value: T) => async (input: unknown) => (asked.push(input), failure ? err(failure) : ok(value));
  const deps: PriceRunRouteDeps = {
    identify: (req) => {
      const role = ROLES.find((r) => r === req.headers['x-role']);
      return role ? ({ name: 'justin', role } satisfies Caller) : null;
    },
    updates: off
      ? null
      : {
          start: { execute: (input) => (asked.push(input), { started: true, scope: input.scope }) },
          stop: { execute: (input) => (asked.push(input), false) },
          dismiss: { execute: (input) => void asked.push(input) },
        },
    readRunLog: { execute: () => ({ from: 'a', to: 'b', entries: [] }) },
    rebuild: off ? null : { execute: answer({ method: 'blend', cards: 0, prices: 0, valueBefore: 0, valueAfter: 0, biggest: [], copy: null }) },
    purge: off ? null : { purge: { execute: answer({ cards: 1, prices: 2, removed: 0, pictures: 0 }) }, tokenState: () => ({ set: false, savedAt: null }) },
  };
  const routes = priceRunRoutes(deps);
  return { base: await serve(routes.handle), asked, routes };
}

const as = (role: string, init: RequestInit = { method: 'POST' }): RequestInit => {
  const headers = new Headers(init.headers);
  headers.set('X-Role', role);
  return { ...init, headers };
};
const result = async (r: Response) => [r.status, r.status === 204 ? null : await r.json()];

describe('the price update’s routes', () => {
  it('check who is calling first', async () => {
    const { base, asked } = await setUp();
    for (const path of ['/pricing/run', '/pricing/stop', '/pricing/dismiss', '/admin/pricing/rebuild', '/admin/pricing/purge-pricecharting']) {
      assert.deepEqual(await result(await fetch(`${base}${path}`, { method: 'POST' })), [401, { error: 'Please sign in', code: 'signin' }], path);
      assert.equal((await fetch(`${base}${path}`, as('viewer'))).status, 403, path);
    }
    assert.equal((await fetch(`${base}/pricing/log`, as('viewer', { method: 'GET' }))).status, 403);
    assert.equal((await fetch(`${base}/admin/pricing/rebuild`, as('editor'))).status, 403);
    assert.deepEqual(asked, []);
  });

  it('run, stop, dismiss and read the log', async () => {
    const { base, asked } = await setUp();
    assert.deepEqual(await result(await fetch(`${base}/pricing/run`, as('editor'))), [202, { started: true, scope: 'all' }]);
    assert.deepEqual(await result(await fetch(`${base}/pricing/run`, as('editor', json({ scope: 'pictures', force: true })))), [202, { started: true, scope: 'pictures' }]);
    assert.deepEqual(await result(await fetch(`${base}/pricing/stop`, as('editor'))), [200, { stopped: false }]);
    assert.deepEqual(await result(await fetch(`${base}/pricing/dismiss`, as('editor'))), [204, null]);
    assert.deepEqual(await result(await fetch(`${base}/pricing/log`, as('editor', { method: 'GET' }))), [200, { from: 'a', to: 'b', entries: [] }]);
    assert.deepEqual(asked, [{ actor: 'justin', scope: 'all', force: false }, { actor: 'justin', scope: 'pictures', force: true }, { by: 'justin' }, { by: 'justin' }]);
  });

  it('refuse a run request that isn’t understood', async () => {
    const { base } = await setUp();
    for (const body of [{ scope: 'photos' }, { force: 'yes' }, { other: 1 }, [], { scope: null }]) {
      assert.deepEqual(await result(await fetch(`${base}/pricing/run`, as('editor', json(body)))), [400, { error: 'Choose what to update: all, prices or pictures.', code: 'invalid_argument' }], JSON.stringify(body));
    }
    const bad = await fetch(`${base}/pricing/run`, as('editor', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }));
    assert.deepEqual(await result(bad), [400, { error: "The request body isn't valid JSON", code: 'invalid_argument' }]);
  });

  it('take a body only when it says it’s JSON', async () => {
    const { base, asked } = await setUp();
    const send = (path: string, role: string, type: string, body: string) => fetch(`${base}${path}`, as(role, { method: 'POST', headers: { 'Content-Type': type }, body }));
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'application/problem+json']) {
      assert.equal((await send('/pricing/run', 'editor', type, '{"scope":"pictures","force":true}')).status, 202, type);
      assert.equal((await send('/admin/pricing/rebuild', 'admin', type, '{"apply":true}')).status, 200, type);
      assert.deepEqual(asked.splice(0), [{ actor: 'justin', scope: 'all', force: false }, { actor: 'justin', apply: false }], type);
    }
    assert.equal((await send('/pricing/run', 'editor', 'Application/JSON; charset=utf-8', '{"scope":"prices"}')).status, 202);
    assert.equal((await send('/admin/pricing/rebuild', 'admin', 'application/json; charset=utf-8', '{"apply":true}')).status, 200);
    assert.deepEqual(asked, [{ actor: 'justin', scope: 'prices', force: false }, { actor: 'justin', apply: true }]);
  });

  it('say when automatic prices are off', async () => {
    const { base } = await setUp({ off: true });
    const off = [503, { error: 'Automatic pricing is turned off on this server', code: 'unavailable' }];
    for (const path of ['/pricing/run', '/pricing/stop', '/pricing/dismiss']) assert.deepEqual(await result(await fetch(`${base}${path}`, as('editor'))), off, path);
    assert.equal((await fetch(`${base}/pricing/log`, as('editor', { method: 'GET' }))).status, 200);
    assert.deepEqual(await result(await fetch(`${base}/admin/pricing/rebuild`, as('admin'))), [400, { error: 'Automatic prices are not available on this server.', code: 'invalid_argument' }]);
    assert.deepEqual(await result(await fetch(`${base}/admin/pricing/purge-pricecharting`, as('admin'))), [400, { error: 'PriceCharting prices are not available on this server.', code: 'invalid_argument' }]);
  });

  it('rebuild and purge, or say why not', async () => {
    const { base, asked } = await setUp();
    assert.equal((await fetch(`${base}/admin/pricing/rebuild`, as('admin', json({ apply: true })))).status, 200);
    assert.deepEqual(await result(await fetch(`${base}/admin/pricing/purge-pricecharting`, as('admin'))), [200, { cards: 1, prices: 2, removed: 0, pictures: 0, pricecharting: { set: false, savedAt: null } }]);
    assert.deepEqual(asked, [{ actor: 'justin', apply: true }, { actor: 'justin' }]);
    const busy = await setUp({ failure: { code: 'UPDATE_RUNNING' } });
    assert.deepEqual(await result(await fetch(`${busy.base}/admin/pricing/rebuild`, as('admin'))), [409, { error: 'A price update is running. Try again when it has finished.', code: 'busy' }]);
    const full = await setUp({ failure: { code: 'NOT_SAVED', message: 'disk full' } });
    assert.deepEqual(await result(await fetch(`${full.base}/admin/pricing/purge-pricecharting`, as('admin'))), [409, { error: 'disk full', code: 'busy' }]);
  });

  it('take the heavy limit for running, rebuilding and purging', async () => {
    const { routes } = await setUp();
    assert.deepEqual(routes.heavyLimit('POST', '/pricing/run'), { role: 'editor' });
    assert.deepEqual(routes.heavyLimit('POST', '/admin/pricing/rebuild'), { role: 'admin' });
    assert.deepEqual(routes.heavyLimit('POST', '/admin/pricing/purge-pricecharting'), { role: 'admin' });
    assert.equal(routes.heavyLimit('POST', '/pricing/stop'), null);
  });
});
