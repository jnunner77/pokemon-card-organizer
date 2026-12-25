import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DailyPriceUpdate } from '#application/pricing/daily-price-update.ts';
import { setUp, until } from './fixtures.ts';

describe('the daily price update', () => {
  it('checks every ten minutes and runs once a day after the set hour', async () => {
    const t = setUp();
    const daily = new DailyPriceUpdate(t.deps, t.run, () => t.schedule.schedule());
    daily.start();
    assert.deepEqual(t.scheduler.repeating, [600_000]);
    assert.deepEqual(t.scheduler.waiting, [600_000]);
    t.clock.at = Date.parse('2026-10-03T11:00:00Z'); // 4:00
    t.scheduler.tick();
    assert.equal(t.current.running, false);
    t.clock.at = Date.parse('2026-10-03T16:00:00Z');
    t.scheduler.runAll();
    await until(() => !t.current.running);
    assert.partialDeepStrictEqual(t.runs.state, { lastRun: { reason: 'schedule', date: '2026-10-03' } });
    assert.equal(daily.dueToday(), false);
    const saves = t.runs.saves.length;
    t.scheduler.tick();
    assert.equal(t.runs.saves.length, saves);
    daily.stop();
    assert.deepEqual(t.scheduler.repeating, []);
  });

  it('does nothing while turned off', () => {
    const t = setUp();
    t.config.set({ pricing: { enabled: false, hour: 0 } });
    new DailyPriceUpdate(t.deps, t.run, () => t.schedule.schedule()).start();
    t.scheduler.tick();
    assert.equal(t.current.running, false);
  });
});
