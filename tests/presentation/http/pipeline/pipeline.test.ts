import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { Identity } from '#application/accounts/identity.ts';
import { Logger } from '#infrastructure/logging/logger.ts';
import { type PipelineOptions, requestPipeline } from '#presentation/http/pipeline/pipeline.ts';
import { Security, type SecurityOptions } from '#presentation/http/pipeline/security.ts';
import { sendJson } from '#presentation/http/respond.ts';
import { combine, Router } from '#presentation/http/router.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
for (const name of ['index.html', 'admin.html', 'login.html']) fs.writeFileSync(path.join(dir, name), name);

const who = (role: 'viewer' | 'admin', via: 'session' | 'token' = 'session'): Identity => ({ id: role, name: role, displayName: role, role, via });

interface Setup extends Partial<PipelineOptions> {
  readonly limits?: Partial<SecurityOptions>;
}

/** The pipeline on a free port: "Cookie: binder_session=viewer|admin" signs in, "Bearer bad" is a forged token. */
async function start(over: Setup = {}) {
  const log = new Logger({ stdout: false });
  const seen: string[] = [];
  const api = new Router()
    .add('GET', '/data', async (req, res) => (seen.push(req.url ?? ''), sendJson(res, 200, {})))
    .add('POST', '/auth/login', async (_req, res) => sendJson(res, 401, {}))
    .add('GET', '/heavy', async (_req, res) => sendJson(res, 200, {}), { heavy: { role: 'admin' } })
    .add('GET', '/boom', async () => {
      throw new Error('kaboom');
    })
    .add('GET', '/full', async () => {
      throw new RangeError('disk full');
    });
  const blob = new Router().add('GET', '/blob/:id', async (req, res) => (seen.push(req.url ?? ''), sendJson(res, 200, {})));
  const { limits, ...options } = over;
  const handler = requestPipeline({
    routes: () => ({ api: combine(api), root: blob }),
    identifyCaller: {
      execute: async ({ sessionToken, bearer }) => ({ identity: sessionToken === 'viewer' || sessionToken === 'admin' ? who(sessionToken) : null, badToken: bearer === 'bad' }),
    },
    identifyGuest: null,
    security: new Security(limits, log),
    publicDir: dir,
    log,
    describeError: (e) => (e instanceof RangeError ? { status: 503, code: 'save_failed', message: e.message } : null),
    ...options,
  });
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const ask = (url: string, o: { method?: string; headers?: Record<string, string>; as?: 'viewer' | 'admin' } = {}) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve, reject) => {
      const headers = { ...o.headers, ...(o.as ? { Cookie: `binder_session=${o.as}` } : {}) };
      http
        .request({ host: '127.0.0.1', port: address.port, path: url, method: o.method ?? 'GET', headers }, (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (c: string) => (text += c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text }));
        })
        .on('error', reject)
        .end();
    });
  return { ask, log, seen };
}
const body = (text: string): unknown => JSON.parse(text);

describe('the request pipeline', () => {
  it('sets the security headers and a request id, with HSTS only over HTTPS', async () => {
    const { ask } = await start({ trustProxy: 1 });
    const plain = await ask('/login.html');
    assert.equal(plain.headers['x-frame-options'], 'DENY');
    assert.match(String(plain.headers['content-security-policy']), /default-src 'self'; script-src 'self' 'wasm-unsafe-eval'/);
    assert.match(String(plain.headers['x-request-id']), /^[0-9a-f]{12}$/);
    assert.equal(plain.headers['strict-transport-security'], undefined);
    assert.equal((await ask('/login.html', { headers: { 'X-Forwarded-Proto': 'https' } })).headers['strict-transport-security'], 'max-age=63072000');
  });

  it('redirects signed-out page visitors relatively, on GET only', async () => {
    const { ask } = await start();
    const r = await ask('/');
    assert.deepEqual([r.status, r.headers.location], [302, 'login.html']);
    assert.equal((await ask('/admin.html', { as: 'viewer' })).headers.location, './');
    assert.equal((await ask('/', { method: 'HEAD' })).status, 200);
  });

  it('answers in order: signed-out before cross-site and limits, then health and routes', async () => {
    const { ask } = await start({ limits: { anonymous: { burst: 1, perMinute: 1 } } });
    const signedOut = await ask('/api/data', { method: 'POST', headers: { Origin: 'http://evil.example' } });
    assert.deepEqual([signedOut.status, body(signedOut.text)], [401, { error: 'Please sign in', code: 'signin' }]);
    for (let i = 0; i < 3; i++) assert.equal((await ask('/api/data')).status, 401);
    const health = await ask('/api/HEALTH');
    assert.deepEqual([health.status, health.headers['cache-control'], body(health.text)], [200, 'no-store', { status: 'ok' }]);
    assert.equal((await ask('/api/health/')).status, 401);
    const cross = await ask('/api/data', { method: 'POST', as: 'viewer', headers: { Origin: 'http://evil.example' } });
    assert.deepEqual([cross.status, body(cross.text)], [403, { error: 'Cross-site requests are not allowed', code: 'not_granted' }]);
    assert.equal((await ask('/api/data', { method: 'POST', as: 'viewer', headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  });

  it('checks cross-site requests without rate limits too', async () => {
    const { ask } = await start({ security: undefined });
    assert.equal((await ask('/api/data', { method: 'DELETE', as: 'viewer', headers: { Origin: 'null' } })).status, 403);
  });

  it('refuses a bad token on every path, after the firewall', async () => {
    const { ask } = await start({ limits: { ip: { burst: 2, perMinute: 1 } } });
    const bad = { headers: { Authorization: 'Bearer bad' } };
    const r = await ask('/login.html', bad);
    assert.deepEqual([r.status, body(r.text)], [401, { error: 'Invalid or expired API token', code: 'token' }]);
    assert.equal((await ask('/api/health', bad)).status, 401);
    assert.equal((await ask('/login.html', bad)).status, 401);
    const limited = await ask('/login.html', bad);
    assert.equal(limited.status, 429);
    assert.equal(limited.headers['retry-after'], '60');
    assert.equal((body(limited.text) as { code: string }).code, 'rate_limited');
  });

  it('closes the connection of a blocked address, health included', async () => {
    const security = new Security();
    const { ask } = await start({ security });
    security.ban('127.0.0.1', 'test');
    const r = await ask('/api/health');
    assert.deepEqual([r.status, r.headers.connection, (body(r.text) as { code: string }).code], [403, 'close', 'blocked']);
    assert.equal((await ask('/api/data', { as: 'admin' })).status, 200);
  });

  it('limits sign-in attempts, administrators too, and matches the address in any case', async () => {
    const { ask } = await start({ limits: { signIn: { burst: 1, perMinute: 1 } } });
    assert.equal((await ask('/API/Auth/Login', { method: 'POST', as: 'admin' })).status, 401);
    assert.equal((await ask('/api/auth/login', { method: 'POST', as: 'admin' })).status, 429);
  });

  it('counts the heavy limit only for callers the route serves', async () => {
    const security = new Security({ heavy: { burst: 1, perMinute: 1 } });
    const { ask } = await start({ security });
    assert.equal((await ask('/api/heavy', { as: 'viewer' })).status, 200);
    assert.equal(security.stats.limited, 0);
    assert.equal((await ask('/api/heavy', { as: 'admin' })).status, 200);
  });

  it('answers 404 for unknown API paths, 403 first under /admin, and plain text for pages', async () => {
    const { ask } = await start();
    const unknown = await ask('/api/nope', { as: 'viewer' });
    assert.deepEqual([unknown.status, body(unknown.text)], [404, { error: 'Not found', code: 'not_found' }]);
    assert.equal((await ask('/api/admin/nope', { as: 'viewer' })).status, 403);
    assert.equal((await ask('/api/admin/nope', { as: 'admin' })).status, 404);
    assert.equal((await ask('/api', { headers: {} })).status, 404);
    assert.equal((await ask('/api/')).status, 401);
    const page = await ask('/apix?k=1', { method: 'PUT' });
    assert.deepEqual([page.status, page.headers['content-type'], page.text], [404, 'text/plain; charset=utf-8', 'Cannot PUT /apix']);
  });

  it('gives routes the part after /api with its query, also for an absolute target', async () => {
    const { ask, seen } = await start();
    await ask('/API/data?a=1', { as: 'viewer' });
    await ask('http://elsewhere.example/api/data?b=2', { as: 'viewer' });
    await ask('/blob/x?c=3', { as: 'viewer' });
    assert.deepEqual(seen, ['/data?a=1', '/data?b=2', '/blob/x?c=3']);
  });

  it('logs the path without its query, and the signed-in name', async () => {
    const { ask, log } = await start();
    await ask('/api/data?k=secret', { as: 'viewer' });
    await ask('/api/health');
    await new Promise((r) => setTimeout(r, 20));
    const entries = log.query({ cat: 'http' });
    assert.deepEqual(entries.map((e) => e.msg.replace(/ \d+ ms$/, '')), ['GET /api/data 200']);
    assert.equal(JSON.stringify(entries).includes('secret'), false);
    assert.equal((entries[0]?.data as { user?: string }).user, 'viewer');
  });

  it('answers meant errors with their status, and anything else with 500', async () => {
    const { ask, log } = await start();
    const full = await ask('/api/full', { as: 'viewer' });
    assert.deepEqual([full.status, body(full.text)], [503, { error: 'disk full', code: 'save_failed' }]);
    const boom = await ask('/api/boom?k=secret', { as: 'viewer' });
    assert.deepEqual([boom.status, body(boom.text)], [500, { error: 'Something went wrong on the server', code: 'internal' }]);
    const errors = log.query({ cat: 'app' }).map((e) => e.msg);
    assert.deepEqual(errors, ['GET /api/boom failed: kaboom', 'GET /api/full: disk full']);
  });

  it('survives a failure to identify the caller', async () => {
    const { ask } = await start({
      identifyCaller: {
        execute: async () => {
          throw new Error('no store');
        },
      },
    });
    assert.equal((await ask('/login.html')).status, 500);
  });
});
