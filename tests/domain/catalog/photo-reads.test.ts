import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dayOf, readsOn, spendRead } from '#domain/catalog/photo-reads.ts';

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
