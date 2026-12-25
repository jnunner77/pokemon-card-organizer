import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dayIn } from '#domain/pricing/calendar.ts';
import { PriceRuns, type RunSummary, zeroCounts } from '#domain/pricing/run.ts';

const AT = '2026-10-03T16:00:00.000Z';
const dayOf = (at: Date) => dayIn('America/Vancouver', at);
const started = (scope: 'all' | 'pictures' = 'all', total = 2) => {
  const runs = PriceRuns.reconstitute({ kept: 'as is' });
  runs.start({ startedAt: AT, reason: 'schedule', scope, total });
  return runs;
};
const summary = (over: Partial<RunSummary> = {}): RunSummary => ({ reason: 'manual', scope: 'all', date: '2026-10-03', startedAt: AT, finishedAt: AT, rate: 1.4, rateDate: null, counts: zeroCounts(), errors: [], ...over });
const ended = { at: AT, dayOf, counts: zeroCounts(), main: { usdToCad: 1.4, usdToCadDate: '2026-10-02' } };

describe('the price update’s state', () => {
  it('starts, keeping fields it doesn’t know; a picture update leaves when prices last started', () => {
    assert.deepEqual(started().toSnapshot(), { kept: 'as is', running: true, startedAt: AT, reason: 'schedule', scope: 'all', pricesStartedAt: AT, done: 0, total: 2, current: null });
    assert.equal('pricesStartedAt' in started('pictures').toSnapshot(), false);
  });

  it('finishes with the summary in the last run and history, saying an earlier problem is over', () => {
    const runs = started();
    runs.report(runs.stalledProblem(60_000, null, AT));
    runs.finished(2, summary());
    assert.equal(runs.running, false);
    assert.equal(runs.problem?.recoveredAt, AT);
    assert.equal(runs.lastRun?.date, '2026-10-03');
    assert.equal(runs.history.length, 1);
    const pictures = started('pictures');
    pictures.finished(2, summary({ scope: 'pictures' }));
    assert.equal(pictures.lastRun, null);
    assert.ok(pictures.toSnapshot()['lastPictureRun']);
  });

  it('keeps 30 runs of history, five errors each', () => {
    const runs = PriceRuns.reconstitute({});
    const errors = Array.from({ length: 9 }, (_, i) => ({ card: String(i), error: 'x' }));
    for (let i = 0; i < 35; i++) runs.finished(0, summary({ errors }));
    assert.equal(runs.history.length, 30);
    assert.equal(runs.history[0]?.errors.length, 5);
  });

  it('says where it was stuck, in the singular or plural', () => {
    const runs = started();
    runs.progressed(0, { card: 'Lapras', since: AT });
    const one = runs.stalledProblem(60_000, 'asking PriceCharting', AT);
    assert.equal(one.title, 'The price update is stuck at card 1 of 2');
    assert.match(one.message, /^Nothing has happened for 1 minute while asking PriceCharting for Lapras\./);
    assert.match(runs.stalledProblem(11 * 60_000, null, AT).message, /for 11 minutes while pricing for Lapras\./);
    assert.match(started().stalledProblem(120_000, 'getting the rate', AT).message, /while getting the rate\. Stop it/);
  });

  it('moves on only from its own stall', () => {
    const runs = started();
    assert.equal(runs.movedOn({ done: 0, current: null }, AT), null);
    runs.stalled(runs.stalledProblem(60_000, null, AT));
    assert.deepEqual(runs.movedOn({ done: 1, current: null }, AT), { card: null });
    assert.match(runs.problem?.message ?? '', /It moved on by itself afterwards\.$/);
  });

  it('writes a failure, a stop and who stopped a stall', () => {
    const runs = started();
    const problem = runs.failureProblem({ scope: 'all', startedAt: AT, reason: 'manual', done: 1, total: 2, error: 'boom', step: null, at: AT });
    assert.equal(problem.title, 'The price update failed at card 2 of 2');
    runs.failed(1, summary({ ended: 'failed' }), problem);
    assert.equal(runs.problem?.kind, 'failed');

    const stopped = started();
    stopped.ended('stopped', ended);
    assert.equal(stopped.running, false);
    assert.partialDeepStrictEqual(stopped.history[0], { ended: 'stopped', rate: 1.4, rateDate: '2026-10-02', date: '2026-10-03', done: 0, total: 2 });
    stopped.noteStoppedBy('justin', stopped.stalledProblem(60_000, null, AT));
    assert.match(stopped.problem?.message ?? '', /justin stopped it\.$/);
  });

  it('words an interruption by how much was done', () => {
    const runs = started();
    assert.match(runs.interruptedProblem('Why.', true, null, AT).message, /^Why\. 0 cards were priced before that\. The daily update starts again/);
    runs.progressed(1, { card: 'Mew', since: AT });
    assert.match(runs.interruptedProblem('Why.', false, 'pricing it', AT).message, /^Why\. It was pricing it for Mew\. 1 card was priced before that\. Start it again/);
  });

  it('recovers only what was left running', () => {
    assert.equal(PriceRuns.reconstitute({ running: false }).recovered(ended), null);
    const runs = started();
    const problem = runs.recovered(ended);
    assert.equal(problem?.kind, 'interrupted');
    assert.equal(problem?.graceful, undefined);
    assert.partialDeepStrictEqual(runs.history[0], { ended: 'interrupted' });
    assert.equal(runs.dismiss(), true);
    assert.equal(runs.dismiss(), false);
  });

  it('notes the settings once', () => {
    const runs = PriceRuns.reconstitute({});
    const method = { method: 'blend', weights: { pricecharting: 50, tcgplayer: 50 }, tolerance: 25 } as unknown as Parameters<PriceRuns['noteSettings']>[1];
    assert.equal(runs.noteSettings(true, method), true);
    assert.equal(runs.noteSettings(true, method), false);
    assert.equal(runs.noteSettings(false, method), true);
  });

  it('is due today until prices have finished or started, but again after a graceful restart', () => {
    const due = (runs: PriceRuns) => runs.isDue('2026-10-03', dayOf);
    assert.equal(due(PriceRuns.reconstitute({})), true);
    assert.equal(due(PriceRuns.reconstitute({ lastRun: summary() })), false);
    assert.equal(due(started()), false);
    assert.equal(due(started('pictures')), true);
    const restart = started();
    restart.report(restart.interruptedProblem('Restart.', true, null, AT));
    assert.equal(due(restart), true);
    const crash = started();
    crash.report(crash.interruptedProblem('Crash.', false, null, AT));
    assert.equal(due(crash), false);
  });

  it('shows the log of the problem, the running update, the last one or the last hour', () => {
    const now = new Date('2026-10-03T17:00:00.000Z');
    const window = (runs: PriceRuns) => runs.logWindow(now);
    const problem = started();
    problem.report(problem.interruptedProblem('x', false, null, AT));
    assert.deepEqual(window(problem), { from: '2026-10-03T15:59:00.000Z', to: now.toISOString() });
    assert.deepEqual(window(started()), { from: '2026-10-03T15:59:00.000Z', to: now.toISOString() });
    assert.deepEqual(window(PriceRuns.reconstitute({ lastRun: summary() })), { from: '2026-10-03T15:59:00.000Z', to: '2026-10-03T16:01:00.000Z' });
    assert.deepEqual(window(PriceRuns.reconstitute({})), { from: '2026-10-03T16:00:00.000Z', to: now.toISOString() });
  });
});
