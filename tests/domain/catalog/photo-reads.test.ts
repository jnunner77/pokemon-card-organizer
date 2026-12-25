import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dailyLimitFrom, dailyLimitNow, dayOf, readsOn, spendRead } from '#domain/catalog/photo-reads.ts';

const NOON = new Date('2026-10-03T12:00:00.000Z');

describe("the day's readings with Claude", () => {
  it('count up from nothing', () => {
    const first = spendRead(null, NOON, 100);
    assert.deepEqual(first, { ok: true, value: { day: '2026-10-03', reads: 1 } });
    assert.ok(first.ok);
    assert.deepEqual(spendRead(first.value, NOON, 100), { ok: true, value: { day: '2026-10-03', reads: 2 } });
  });

  it('start again on a new UTC day', () => {
    assert.equal(readsOn({ day: '2026-10-02', reads: 100 }, dayOf(NOON)), 0);
    assert.deepEqual(spendRead({ day: '2026-10-02', reads: 100 }, new Date('2026-10-03T00:00:00.000Z'), 100), { ok: true, value: { day: '2026-10-03', reads: 1 } });
  });

  it('are refused at the limit', () => {
    assert.deepEqual(spendRead({ day: '2026-10-03', reads: 99 }, NOON, 100), { ok: true, value: { day: '2026-10-03', reads: 100 } });
    assert.deepEqual(spendRead({ day: '2026-10-03', reads: 100 }, NOON, 100), { ok: false, error: { code: 'DAILY_LIMIT_REACHED', limit: 100 } });
  });
});

describe('the daily limit setting', () => {
  it('is 100 when unset or empty, else a whole number, and 0 means none', () => {
    assert.deepEqual(dailyLimitFrom(undefined), { ok: true, value: 100 });
    assert.deepEqual(dailyLimitFrom('  '), { ok: true, value: 100 });
    assert.deepEqual(dailyLimitFrom('25'), { ok: true, value: 25 });
    assert.deepEqual(dailyLimitFrom('0'), { ok: true, value: 0 });
    for (const bad of ['abc', '-1', '1.5', '10 a day', '1e3']) assert.deepEqual(dailyLimitFrom(bad), { ok: false, error: { code: 'INVALID_DAILY_LIMIT' } }, bad);
  });

  it('refuses every reading at 0', () => {
    assert.deepEqual(spendRead(null, NOON, 0), { ok: false, error: { code: 'DAILY_LIMIT_REACHED', limit: 0 } });
  });

  it('use the limit an administrator saved, else the server default', () => {
    assert.equal(dailyLimitNow(null, 100), 100);
    assert.equal(dailyLimitNow(undefined, 100), 100);
    assert.equal(dailyLimitNow(0, 100), 0);
    assert.equal(dailyLimitNow(5, 100), 5);
  });
});
