import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PROGRESS_SAVE_MS, RunProgress } from '#domain/pricing/run-progress.ts';

describe('a running update’s progress', () => {
  const T = 1_000_000;

  it('is saved at most every 15 seconds unless forced', () => {
    const p = new RunProgress(T, null);
    assert.equal(p.toSave(T, true), null);
    p.started('Lapras', new Date(T));
    assert.ok(p.toSave(T, false));
    p.saved();
    p.counted(1);
    assert.equal(p.toSave(T + PROGRESS_SAVE_MS - 1, false), null);
    assert.equal(p.unsaved, true);
    assert.deepEqual(p.toSave(T + PROGRESS_SAVE_MS, false), { done: 1, current: { card: 'Lapras', since: new Date(T).toISOString() } });
    p.saved();
    assert.equal(p.unsaved, false);
    assert.ok(p.toSave(T + PROGRESS_SAVE_MS, true));
  });

  it('counts a card skipped before any started', () => {
    const p = new RunProgress(T, null);
    p.counted(1);
    assert.deepEqual(p.shown, { done: 1, current: null });
    p.started('Mew', new Date(T));
    assert.equal(p.shown?.done, 1);
  });

  it('knows how long it has been idle and whether it was flagged', () => {
    const p = new RunProgress(T, null);
    assert.equal(p.idleFor(T + 5), 5);
    p.flagStalled();
    assert.equal(p.stalled, true);
    assert.equal(p.moveOn(), true);
    assert.equal(p.moveOn(), false);
  });
});
