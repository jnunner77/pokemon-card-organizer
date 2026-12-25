import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DismissRunProblem } from '#application/pricing/dismiss-run-problem.ts';
import { InterruptPriceUpdate } from '#application/pricing/interrupt-price-update.ts';
import { RecoverPriceUpdate } from '#application/pricing/recover-price-update.ts';
import { StartPriceUpdate } from '#application/pricing/start-price-update.ts';
import { StopPriceUpdate } from '#application/pricing/stop-price-update.ts';
import { card, holding, setUp, until } from './fixtures.ts';

async function stuck() {
  const t = setUp();
  t.ledger.seed('cards', 'a', card());
  t.ledger.seed('cards', 'b', card());
  const held = holding(t);
  const run = t.run.execute('manual');
  await until(() => held.waiting() > 0);
  return { t, held, run };
}

describe('controlling a running update', () => {
  it('flags a stall, once, from the watchdog', async () => {
    const { t, held, run } = await stuck();
    assert.equal(t.checkStalled.execute(), null);
    t.clock.at += 11 * 60_000;
    t.scheduler.tick();
    assert.partialDeepStrictEqual(t.runs.state['problem'], { kind: 'stalled', step: 'asking PriceCharting', card: 'Lapras 30th Celebration 131/128' });
    assert.equal(t.checkStalled.execute(), null);
    held.release();
    await run;
  });

  it('notes a stalled run that moves on', async () => {
    const { t, held, run } = await stuck();
    t.clock.at += 11 * 60_000;
    t.checkStalled.execute();
    held.release();
    await run;
    assert.partialDeepStrictEqual(t.runs.state['problem'], { kind: 'stalled' });
    assert.match(String((t.runs.state['problem'] as { message: string }).message), /moved on by itself/);
  });

  it('stops a run at once, so another can start while the request still hangs', async () => {
    const { t, held, run } = await stuck();
    t.clock.at += 11 * 60_000;
    t.checkStalled.execute();
    assert.equal(new StopPriceUpdate(t.deps).execute({ by: 'justin' }), true);
    assert.equal(t.current.running, false);
    assert.partialDeepStrictEqual(t.runs.state, { running: false, current: null, history: [{ ended: 'stopped', done: 0, total: 2 }] });
    assert.match((t.runs.state['problem'] as { message: string }).message, /justin stopped it\.$/);
    assert.equal(new StopPriceUpdate(t.deps).execute({ by: 'justin' }), false);
    const again = t.run.execute('manual', 'prices');
    held.release();
    const [first, second] = await Promise.all([run, again]);
    assert.equal(first.ended, 'stopped');
    assert.equal(second.counts.updated, 2);
    assert.equal((t.runs.state['history'] as unknown[]).length, 2);
  });

  it('writes down a shutdown or a crash at once', async () => {
    for (const [interruption, message, graceful] of [
      [{ cause: 'shutdown', why: 'Restart' }, /^Restart during the update\. It was asking PriceCharting for /, true],
      [{ cause: 'crash', error: new Error('boom') }, /^The server crashed during the update: boom\./, undefined],
    ] as const) {
      const { t, held, run } = await stuck();
      const problem = new InterruptPriceUpdate(t.deps).execute(interruption);
      assert.match(problem?.message ?? '', message);
      assert.equal(problem?.graceful, graceful);
      assert.partialDeepStrictEqual(t.runs.state, { running: false, problem: { kind: 'interrupted' }, history: [{ ended: 'interrupted' }] });
      held.release();
      await run;
      assert.equal(new InterruptPriceUpdate(t.deps).execute(interruption), null);
    }
  });

  it('recovers a run left running, and the banner can be dismissed', async () => {
    const t = setUp();
    t.runs.state = { running: true, startedAt: '2026-10-03T12:00:00.000Z', reason: 'schedule', done: 24, total: 40 };
    const recover = new RecoverPriceUpdate(t.deps);
    assert.equal(recover.execute()?.title, 'The price update was interrupted at card 25 of 40');
    assert.equal(recover.execute(), null);
    new DismissRunProblem(t.deps).execute({ by: 'justin' });
    assert.equal(t.runs.state['problem'], null);
    assert.equal(t.log.query({ cat: 'pricing' })[0]?.msg, 'justin dismissed the price update problem');
  });

  it('starts without waiting and says who did', async () => {
    const t = setUp();
    const start = new StartPriceUpdate({ run: t.run, current: t.current, log: t.log });
    assert.deepEqual(start.execute({ actor: 'justin', scope: 'pictures', force: true }), { started: true, scope: 'all' });
    await until(() => !t.current.running);
    t.ledger.seed('cards', 'a', card({ pricing: { source: 'tcgplayer', id: '7' } }));
    assert.deepEqual(start.execute({ actor: 'justin', scope: 'pictures', force: false }), { started: true, scope: 'pictures' });
    assert.deepEqual(start.execute({ actor: 'justin', scope: 'all', force: false }), { started: false, scope: 'pictures' });
    await until(() => !t.current.running);
    assert.ok(t.log.query({ cat: 'pricing' }).some((e) => e.msg === 'justin started a picture update, asking the card databases again'));
  });
});
