import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { NoToken, ProductGone, SourcePaused, SourceRefused } from '#application/pricing/errors.ts';
import { PC_RULES, PriceCharting, type PriceChartingOptions } from '#infrastructure/pricing/pricecharting.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
let files = 0;

const product = { status: 'success', id: '100', 'product-name': 'Lapras #131', 'console-name': 'Pokemon Set', 'loose-price': 100 };
const ok = () => Response.json(product);

/** PriceCharting with a clock that only moves when it waits, and a fetcher answering from `answers` (then success). */
function setUp(answers: (() => Response)[] = [], over: Partial<PriceChartingOptions> = {}) {
  const clock = { now: Date.parse('2026-10-18T12:00:00Z') };
  const at: number[] = [];
  const asked: { url: string; body: string }[] = [];
  const waits: number[] = [];
  const usageFile = path.join(dir, `usage-${files++}.json`);
  const options: PriceChartingOptions = {
    token: () => 'secret-token',
    fetcher: async (url, init) => {
      at.push(clock.now);
      asked.push({ url, body: String(init?.body) });
      return (answers.shift() ?? ok)();
    },
    now: () => clock.now,
    pause: async (ms) => {
      waits.push(ms);
      clock.now += ms;
    },
    cacheMs: 0,
    usageFile,
    ...over,
  };
  return { clock, at, asked, waits, options, usageFile, api: new PriceCharting(options) };
}

const gaps = (at: number[]) => at.slice(1).map((t, i) => t - (at[i] ?? 0));

describe("PriceCharting's guard", () => {
  it('keeps calls apart, including the retries of a busy answer', async () => {
    const t = setUp([() => new Response('busy', { status: 503 })]);
    await t.api.product('100');
    await t.api.product('101');
    assert.equal(t.at.length, 3);
    for (const g of gaps(t.at)) assert.ok(g >= PC_RULES.gapMs, `${g}`);
  });

  it('never calls closer together than PriceCharting allows', () => {
    assert.equal(setUp([], { gapMs: 1 }).api.usageNow().gapMs, PC_RULES.minGapMs);
  });

  it('keeps the token out of the address', async () => {
    const t = setUp();
    await t.api.product('100');
    assert.ok(!t.asked[0]?.url.includes('secret-token'));
    assert.ok(t.asked[0]?.body.includes('secret-token'));
  });

  it('cools down after a 429, for at least its time or as long as Retry-After asks, across a restart', async () => {
    const t = setUp([() => new Response('', { status: 429 })]);
    await assert.rejects(t.api.product('100'), SourcePaused);
    assert.equal(Date.parse(t.api.usageNow().pausedUntil ?? '') - t.clock.now, PC_RULES.coolDownMs);
    const again = new PriceCharting(t.options);
    await assert.rejects(again.product('100'), SourcePaused);
    assert.equal(t.at.length, 1);
    t.clock.now += PC_RULES.coolDownMs + 1;
    await again.product('100');
    assert.equal(t.at.length, 2);

    const long = setUp([() => new Response('', { status: 429, headers: { 'Retry-After': '3600' } })]);
    await assert.rejects(long.api.product('100'), SourcePaused);
    assert.equal(Date.parse(long.api.usageNow().pausedUntil ?? '') - long.clock.now, 3600_000);
  });

  it('stops all calls after failures in a row, then asks again', async () => {
    const down = () => new Response('', { status: 500 });
    const t = setUp(Array.from({ length: PC_RULES.breakerAfter * PC_RULES.attempts }, () => down));
    for (let i = 0; i < PC_RULES.breakerAfter; i++) await assert.rejects(t.api.product('100'), /answered 500/);
    const made = t.at.length;
    await assert.rejects(t.api.product('100'), SourcePaused);
    assert.equal(t.at.length, made);
    t.clock.now += PC_RULES.breakerMs + 1;
    await t.api.product('100');
    assert.equal(t.api.usageNow().failuresInARow, 0);
  });

  it('counts the day\'s calls across a restart, and starts again the next day', async () => {
    const t = setUp([], { dailyLimit: 2 });
    await t.api.product('100');
    await t.api.product('100');
    const again = new PriceCharting(t.options);
    assert.match(again.out() ?? '', /daily call budget \(2\) is spent/);
    await assert.rejects(again.product('100'), SourcePaused);
    assert.equal(t.at.length, 2);
    t.clock.now += 86_400_000;
    await again.product('100');
    assert.equal(again.usageNow().calls, 1);
  });

  it('asks nothing without a token', async () => {
    const t = setUp([], { token: () => null });
    await assert.rejects(t.api.product('100'), NoToken);
    assert.equal(t.api.ready, false);
    assert.equal(t.at.length, 0);
  });

  it('says a product is gone, or the token refused', async () => {
    const gone = setUp([() => new Response(JSON.stringify({ status: 'error', 'error-message': 'No such product' }), { status: 400 })]);
    await assert.rejects(gone.api.product('100'), ProductGone);
    const refused = setUp([() => new Response(JSON.stringify({ status: 'error', 'error-message': 'Unknown access token' }), { status: 401 })]);
    await assert.rejects(refused.api.check('x'), (e) => e instanceof SourceRefused && /didn't accept the API token/.test(e.message));
  });
});
