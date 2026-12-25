import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import type { Identity } from '#application/accounts/identity.ts';
import type { Role } from '#application/access.ts';
import { liveRoutes, type LiveRouteDeps } from '#presentation/live/routes.ts';
import { serve } from '../fixtures.ts';

const listeners = <T>() => {
  const all = new Set<(e: T) => void>();
  return { all, subscribe: (fn: (e: T) => void) => (all.add(fn), () => void all.delete(fn)), send: (e: T) => all.forEach((fn) => fn(e)) };
};
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok());
};

async function setUp(role: Role | null = 'editor', over: Partial<LiveRouteDeps> = {}) {
  const ledger = listeners<object>();
  const trades = listeners<{ id: string; trade: null }>();
  let now: Role | null = role;
  let released = 0;
  const identity = (r: Role): Identity => ({ id: 'm1', name: 'm', displayName: 'M', role: r, via: 'session' });
  const routes = liveRoutes({
    identify: () => (role ? identity(role) : null),
    identifyCaller: { execute: async () => ({ identity: now ? identity(now) : null, badToken: false }) },
    streams: () => ({ release: () => void released++ }),
    ledger,
    openTrades: trades,
    ...over,
  });
  const base = await serve(routes.handle);
  return { base, ledger, trades, released: () => released, signOut: () => (now = null) };
}

/** An open stream and the text it has sent. */
async function open(base: string) {
  let text = '';
  let ended = false;
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => http.get(`${base}/events`, resolve).on('error', reject));
  res.setEncoding('utf8');
  res.on('data', (c: string) => (text += c));
  res.on('end', () => (ended = true));
  return { res, text: () => text, ended: () => ended };
}

describe('live updates', () => {
  it('say hello, then send changes and open trades in order', async () => {
    const s = await setUp();
    const stream = await open(s.base);
    assert.equal(stream.res.statusCode, 200);
    assert.equal(stream.res.headers['content-type'], 'text/event-stream');
    assert.equal(stream.res.headers['x-accel-buffering'], 'no');
    s.ledger.send({ type: 'reset' });
    s.trades.send({ id: 't1', trade: null });
    await until(() => stream.text().includes('openTrade'));
    assert.equal(stream.text(), 'event: hello\ndata: {}\n\ndata: {"type":"reset"}\n\ndata: {"type":"openTrade","id":"t1","trade":null}\n\n');
    stream.res.destroy();
  });

  it('keep open trades from viewers', async () => {
    const s = await setUp('viewer');
    const stream = await open(s.base);
    s.trades.send({ id: 't1', trade: null });
    s.ledger.send({ type: 'reset' });
    await until(() => stream.text().includes('reset'));
    assert.doesNotMatch(stream.text(), /openTrade/);
    stream.res.destroy();
  });

  it('end when the session ends, and give the connection back once', async () => {
    const s = await setUp();
    const stream = await open(s.base);
    s.signOut();
    s.ledger.send({ type: 'reset' });
    await until(stream.ended);
    assert.equal(s.released(), 1);
    assert.equal(s.ledger.all.size + s.trades.all.size, 0);
  });

  it('give the connection back when the page goes away', async () => {
    const s = await setUp();
    const stream = await open(s.base);
    stream.res.destroy();
    await until(() => s.released() === 1);
    assert.equal(s.ledger.all.size, 0);
  });

  it('refuse signed-out callers, and connections over the limit', async () => {
    const out = await setUp(null);
    assert.equal((await fetch(`${out.base}/events`)).status, 401);
    const full = await setUp('viewer', { streams: () => ({ refused: { status: 429, code: 'rate_limited', message: 'Too many', retryAfter: 30 } }) });
    const r = await fetch(`${full.base}/events`);
    assert.deepEqual([r.status, r.headers.get('retry-after'), await r.json()], [429, '30', { error: 'Too many', code: 'rate_limited' }]);
  });
});
