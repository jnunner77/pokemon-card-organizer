import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { Identity } from '#application/accounts/identity.ts';
import { MemoryTrafficMonitor } from '#infrastructure/memory/traffic.ts';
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
    // Answers that stay open, as live updates and long downloads do.
    .add('GET', '/stream', async (_req, res) => void res.writeHead(200).write('hello'))
    .add('GET', '/guest/events', async (_req, res) => void res.writeHead(200).write('hello'))
    .add('POST', '/auth/login', async (_req, res) => sendJson(res, 401, {}))
    .add('POST', '/auth/password', async (_req, res) => sendJson(res, 401, {}))
    .add('POST', '/auth/logout', async (_req, res) => sendJson(res, 204, {}))
    .add('POST', '/auth/setup', async (_req, res) => sendJson(res, 200, {}))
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
  return { ask, log, seen, port: address.port };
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

describe('past the monthly traffic limit', () => {
  const pages = path.join(import.meta.dirname, '../../../../public');
  const token: Identity = who('admin', 'token');
  const signedIn: PipelineOptions['identifyCaller'] = {
    execute: async ({ sessionToken, bearer }) => ({
      identity: bearer === 'admins-token' ? token : sessionToken === 'viewer' || sessionToken === 'admin' ? who(sessionToken) : null,
      badToken: bearer === 'bad',
    }),
  };
  const closed = async (over: Setup = {}) => {
    const traffic = new MemoryTrafficMonitor();
    traffic.setOver(true);
    const app = await start({ traffic, publicDir: pages, identifyCaller: signedIn, ...over });
    return { ...app, traffic };
  };
  const code = (r: { status: number; text: string }) => [r.status, (body(r.text) as { code: string }).code];
  const asGuest = {
    identifyGuest: { execute: async () => ({ id: 'g1', name: 'Gale' }) } as unknown as NonNullable<PipelineOptions['identifyGuest']>,
    headers: { Cookie: 'binder_guest=x' },
  };

  it('lets only an administrator signed in with a session use the server', async () => {
    const { ask, seen } = await closed({ identifyGuest: asGuest.identifyGuest });
    assert.equal((await ask('/api/data', { as: 'admin' })).status, 200);
    assert.equal((await ask('/blob/x', { as: 'admin' })).status, 200);
    assert.equal((await ask('/index.html', { as: 'admin' })).status, 200);
    for (const o of [{ as: 'viewer' as const }, {}, { headers: { Authorization: 'Bearer admins-token' } }, { headers: { Authorization: 'Bearer bad' } }, { headers: asGuest.headers }]) {
      assert.deepEqual(code(await ask('/api/data', o)), [503, 'traffic_limit']);
    }
    assert.deepEqual(code(await ask('/api/guest/login', { method: 'POST', headers: asGuest.headers })), [503, 'traffic_limit']);
    assert.deepEqual(code(await ask('/api/auth/setup', { method: 'POST' })), [503, 'traffic_limit']);
    assert.deepEqual(code(await ask('/api/auth/login', { method: 'GET' })), [503, 'traffic_limit']);
    assert.deepEqual(code(await ask('/blob/x', { method: 'DELETE', as: 'viewer' })), [503, 'traffic_limit']);
    assert.deepEqual(seen, ['/data', '/blob/x']);
  });

  it('answers pages with the one small sign-in page and its script', async () => {
    const { ask } = await closed();
    for (const url of ['/', '/index.html', '/login.html', '/guest.html?k=abc', '/app.js', '/styles.css', '/blob/x']) {
      const r = await ask(url);
      assert.deepEqual([url, r.status, r.headers['content-type'], r.headers['cache-control']], [url, 503, 'text/html; charset=utf-8', 'no-store']);
      // The one nested address has a <base> back to the app as well.
      assert.equal(r.text.replace('\n<base href="../">', ''), fs.readFileSync(path.join(pages, 'closed.html'), 'utf8'));
    }
    const script = await ask('/closed.js', { as: 'viewer' });
    assert.deepEqual([script.status, script.headers['content-type']], [200, 'text/javascript; charset=utf-8']);
    const head = await ask('/', { method: 'HEAD' });
    assert.deepEqual([head.status, head.text], [503, '']);
    const html = (await ask('/')).text;
    assert.ok(Buffer.byteLength(html) + Buffer.byteLength(script.text) < 4096);
    // Nothing else to fetch: no stylesheet, font or picture, and one script.
    assert.deepEqual(html.match(/(src|href)="[^"]*"/g), ['href="data:,"', 'src="closed.js"']);
    assert.doesNotMatch(html, /url\(|@import/);
    assert.match(html, /<form method="post">/);
  });

  it('says a few words in plain text when the page files are missing', async () => {
    const { ask } = await closed({ publicDir: dir });
    const r = await ask('/');
    assert.deepEqual([r.status, r.headers['content-type']], [503, 'text/plain; charset=utf-8']);
    assert.match(r.text, /traffic limit/);
  });

  it('still lets people sign in and out and change their password, and answers the health check', async () => {
    const { ask } = await closed();
    for (const as of [undefined, 'viewer'] as const) {
      // The route's own answer: it was reached.
      assert.equal((await ask('/api/auth/login', { method: 'POST', ...(as ? { as } : {}) })).status, 401);
      assert.equal((await ask('/api/auth/password', { method: 'POST', ...(as ? { as } : {}) })).status, 401);
      assert.equal((await ask('/api/auth/logout', { method: 'POST', ...(as ? { as } : {}) })).status, 204);
      const health = await ask('/api/health', as ? { as } : {});
      assert.deepEqual([health.status, body(health.text)], [200, { status: 'ok' }]);
    }
    assert.equal((await ask('/api/health', { method: 'HEAD' })).status, 200);
  });

  it('limits each address without ever blocking it, so an administrator there can still sign in', async () => {
    const security = new Security({ ban: { violations: 2 } as SecurityOptions['ban'] });
    const { ask } = await closed({ security });
    for (let i = 0; i < 20; i++) assert.equal((await ask('/')).status, 503);
    // The script has its own count, so the page loads 20 times with it.
    for (let i = 0; i < 20; i++) assert.equal((await ask('/closed.js')).status, 200);
    for (const url of ['/', '/closed.js']) assert.deepEqual([url, ...code(await ask(url))], [url, 429, 'rate_limited']);
    // Neither has used up anything else's.
    assert.deepEqual(code(await ask('/api/data')), [503, 'traffic_limit']);
    for (let i = 0; i < 19; i++) await ask('/api/data');
    const r = await ask('/api/data');
    assert.deepEqual([...code(r), r.headers['retry-after']], [429, 'rate_limited', '3']);
    // With all three used up, the health check still answers, however often.
    for (let i = 0; i < 30; i++) {
      for (const method of ['GET', 'HEAD']) assert.equal((await ask('/api/health', { method })).status, 200);
    }
    assert.equal((await ask('/api/data')).status, 429);
    assert.deepEqual(security.listBans(), []);
    assert.equal((await ask('/api/auth/login', { method: 'POST' })).status, 401);
    assert.equal((await ask('/api/data', { as: 'admin' })).status, 200);
    assert.equal((await ask('/api/health', { as: 'admin' })).status, 200);
  });

  it("keeps the sign-in page's allowance from tabs that retry or load files", async () => {
    const tabs: (readonly (readonly [string, string])[])[] = [
      [['/api/events', 'GET'], ['/api/data', 'HEAD']],
      [['/blob/x', 'GET'], ['/app.js', 'GET']],
    ];
    for (const requests of tabs) {
      const { ask } = await closed();
      let last = 0;
      for (let i = 0; i < 45; i++) {
        const [url, method] = requests[i % 2] ?? ['/', 'GET'];
        last = (await ask(url, { method })).status;
      }
      assert.equal(last, 429);
      for (let i = 0; i < 20; i++) assert.equal((await ask('/')).status, 503);
      for (let i = 0; i < 20; i++) assert.equal((await ask('/closed.js')).status, 200);
    }
  });

  it('marks its refusals, and nothing else, with X-Traffic-Limit', async () => {
    const marked = async (ask: Awaited<ReturnType<typeof closed>>['ask'], url: string, o: Parameters<typeof ask>[1] = {}) => {
      const r = await ask(url, o);
      return [r.status, r.headers['x-traffic-limit']];
    };
    const { ask } = await closed({ security: new Security({ closed: { burst: 2, perMinute: 1 } }) });
    assert.deepEqual(await marked(ask, '/api/data'), [503, 'reached']);
    assert.deepEqual(await marked(ask, '/api/data', { method: 'HEAD' }), [503, 'reached']);
    assert.deepEqual(await marked(ask, '/api/data', { method: 'HEAD' }), [429, 'reached']);
    assert.deepEqual(await marked(ask, '/api/data', { as: 'admin' }), [200, undefined]);
    assert.deepEqual(await marked(ask, '/api/auth/login', { method: 'POST' }), [401, undefined]);
    assert.deepEqual(await marked(ask, '/api/health'), [200, undefined]);
    // An ordinary limit below the monthly one isn't marked.
    const below = await start({ traffic: new MemoryTrafficMonitor(), security: new Security({ ip: { burst: 1, perMinute: 1 } }) });
    await below.ask('/api/data', { as: 'viewer' });
    assert.deepEqual(await marked(below.ask, '/api/data', { method: 'HEAD', as: 'viewer' }), [429, undefined]);
  });

  it('points the page back up to the app at a nested address, under a sub-path too', async () => {
    const { ask } = await closed();
    const file = fs.readFileSync(path.join(pages, 'closed.html'), 'utf8');
    for (const url of ['/', '/index.html']) assert.equal((await ask(url)).text, file);
    for (const url of ['/admin/', '/admin/x', '/a/b/c?d=/e']) {
      const { text } = await ask(url);
      const base = /<base href="((?:\.\.\/)+)">/.exec(text)?.[1];
      assert.ok(base, url);
      // What the browser makes of the page's relative addresses, at the root and under /binder/.
      for (const root of ['http://binder.example/', 'http://example.org/binder/']) {
        const from = new URL(base, new URL(url.slice(1), root));
        assert.equal(new URL('closed.js', from).href, `${root}closed.js`, url);
      }
      assert.equal(text.replace(`\n<base href="${base}">`, ''), file);
    }
    const deep = (await ask('/a'.repeat(4000))).text;
    assert.ok(Buffer.byteLength(deep) < Buffer.byteLength(file) + 60);
  });

  it('never limits a trusted address', async () => {
    const { ask } = await closed({ security: new Security({ allowlist: ['127.0.0.1'] }) });
    for (let i = 0; i < 25; i++) assert.equal((await ask('/')).status, 503);
  });

  it('still turns away a blocked address first', async () => {
    const security = new Security();
    const { ask } = await closed({ security });
    security.ban('127.0.0.1', 'test');
    assert.deepEqual(code(await ask('/')), [403, 'blocked']);
    assert.equal((await ask('/api/data', { as: 'admin' })).status, 200);
  });

  it('leaves the refusals out of the log, but not a real 503', async () => {
    const { ask, log } = await closed({ security: new Security({ closed: { burst: 1, perMinute: 1 } }) });
    assert.equal((await ask('/api/data')).status, 503);
    assert.equal((await ask('/api/data')).status, 429);
    assert.equal((await ask('/api/full', { as: 'admin' })).status, 503);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(log.query({ cat: 'http' }).map((e) => `${e.level} ${e.msg.replace(/ \d+ ms$/, '')}`), ['error GET /api/full 503']);
  });

  it('writes one line when the limit is reached', async () => {
    const traffic = new MemoryTrafficMonitor();
    const { log } = await start({ traffic });
    traffic.setOver(true);
    traffic.setOver(true);
    assert.deepEqual(log.query({ cat: 'app' }).map((e) => `${e.level} ${e.msg}`), ["info The server's monthly traffic limit is reached: only administrators are let in"]);
  });

  it('ends what is open for everyone but an administrator when the limit is reached', async () => {
    const traffic = new MemoryTrafficMonitor();
    const { port } = await start({ traffic, identifyCaller: signedIn, identifyGuest: asGuest.identifyGuest });
    const open = (url: string, headers: Record<string, string>) =>
      new Promise<{ ended: () => boolean; close: () => void }>((resolve, reject) => {
        let ended = false;
        const req = http.get({ host: '127.0.0.1', port, path: url, headers, agent: false }, (res) => {
          res.on('error', () => {});
          res.on('close', () => (ended = true));
          res.once('data', () => resolve({ ended: () => ended, close: () => req.destroy() }));
        });
        req.on('error', reject);
      });
    const viewer = await open('/api/stream', { Cookie: 'binder_session=viewer' });
    const admin = await open('/api/stream', { Cookie: 'binder_session=admin' });
    const byToken = await open('/api/stream', { Authorization: 'Bearer admins-token' });
    const guest = await open('/api/guest/events', asGuest.headers);
    traffic.setOver(true);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual([viewer.ended(), admin.ended(), byToken.ended(), guest.ended()], [true, false, true, true]);
    admin.close();
  });

  it('works as before below the limit', async () => {
    const traffic = new MemoryTrafficMonitor();
    const { ask } = await start({ traffic, identifyCaller: signedIn });
    traffic.setOver(false);
    assert.equal((await ask('/api/data', { as: 'viewer' })).status, 200);
    assert.equal((await ask('/')).status, 302);
  });
});
