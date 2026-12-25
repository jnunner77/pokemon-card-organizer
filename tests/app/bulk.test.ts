import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';
import { type HttpError, ThrowingSecurity as Security } from './support/security.ts';

// public/bulk.js is a plain browser script; load it the way the page does.
type Failure = { id: string; error: (Error & { code?: string }) | null };
type Words = { doing: string; did: string; not: string };
interface BinderBulk {
  retryJob(job: { ids: string[]; total: number; savedBefore?: number; words?: Words }, result: { saved: string[]; failed: Failure[]; stopped: Error | null }): { job: { ids: string[]; total: number; savedBefore?: number }; left: string[]; error: Error | null; text: string } | null;
  run(ids: string[], save: (id: string) => Promise<unknown>, opts?: Record<string, unknown>): Promise<{ saved: string[]; failed: Failure[]; stopped: (Error & { code?: string }) | null }>;
  progressText(settled: number, total: number, words?: Words): string;
  partialText(saved: number, total: number, failed: number, error?: { message?: string } | null, words?: Words): string;
}
const sandbox = { window: {} as { BinderBulk: BinderBulk } };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/bulk.js'), 'utf8'), sandbox);
const B = sandbox.window.BinderBulk;

const clock = () => {
  const c = { t: 0, waits: [] as number[] };
  return { c, now: () => c.t, sleep: (ms: number) => { c.waits.push(ms); c.t += ms; return Promise.resolve(); } };
};
const problem = (code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(`${code} happened`), { code }, extra);
const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${i + 1}`);

describe('saving many cards', () => {
  it('saves every card, reporting progress, never more than the limit at once', async () => {
    const k = clock();
    let live = 0, peak = 0;
    const progress: number[] = [];
    const r = await B.run(ids(10), async () => { live++; peak = Math.max(peak, live); await new Promise((ok) => setTimeout(ok, 1)); live--; }, { ...k, concurrency: 3, onProgress: (n: number, t: number) => { expect(t).toBe(10); progress.push(n); } });
    expect(r).toEqual({ saved: ids(10), failed: [], stopped: null });
    expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  it('fails only the card the server refused, keeping ids in order', async () => {
    const r = await B.run(ids(5), async (id) => { if (id === 'c3') throw problem('invalid_argument'); }, clock());
    expect(r.saved).toEqual(['c1', 'c2', 'c4', 'c5']);
    expect(r.failed.map((f) => [f.id, f.error?.code])).toEqual([['c3', 'invalid_argument']]);
    expect(r.stopped).toBeNull();
  });

  it('waits as long as the server says on rate_limited, then saves', async () => {
    const k = clock();
    let first = true;
    const r = await B.run(['a'], async () => { if (first) { first = false; throw problem('rate_limited', { retryAfter: 2 }); } }, k);
    expect(r.saved).toEqual(['a']);
    expect(k.c.waits).toEqual([2000]);
  });

  it('keeps waiting while the server keeps saying wait: a rate-limited card is never given up on', async () => {
    const k = clock();
    let limited = 8;
    const r = await B.run(['a'], async () => { if (limited-- > 0) throw problem('rate_limited', { retryAfter: 1 }); }, k);
    expect(r.saved).toEqual(['a']);
    expect(r.failed).toEqual([]);
    expect(k.c.waits.length).toBe(8);
  });

  it('waits a second without a Retry-After, and spaces later requests out', async () => {
    const k = clock();
    const starts: number[] = [];
    let limited = true;
    const r = await B.run(ids(4), async () => { starts.push(k.c.t); if (limited) { limited = false; throw problem('rate_limited'); } }, { ...k, concurrency: 1 });
    expect(r.saved).toEqual(ids(4));
    expect(k.c.waits[0]).toBe(1000);
    const after = starts.slice(2);
    for (let i = 1; i < after.length; i++) expect(after[i] - after[i - 1]).toBeGreaterThanOrEqual(260);
  });

  it('retries an unreachable server with growing waits, then gives up on the card', async () => {
    const k = clock();
    let calls = 0;
    const r = await B.run(['a'], async () => { calls++; throw problem('unavailable'); }, k);
    expect(calls).toBe(5);
    expect(k.c.waits).toEqual([500, 1000, 2000, 4000]);
    expect(r.failed.map((f) => f.id)).toEqual(['a']);
  });

  it('stops when saving is not allowed, failing the cards it never tried', async () => {
    const called: string[] = [];
    const r = await B.run(ids(6), async (id) => { called.push(id); throw problem('forbidden'); }, { ...clock(), concurrency: 1 });
    expect(called).toEqual(['c1']);
    expect(r.stopped?.code).toBe('forbidden');
    expect(r.saved).toEqual([]);
    expect(r.failed.map((f) => f.id)).toEqual(ids(6));
    expect(r.failed.every((f) => f.error?.code === 'forbidden')).toBe(true);
  });

  it('stops when the sign-in ended, sending only the first card and keeping its message', async () => {
    const called: string[] = [];
    const r = await B.run(ids(6), async (id) => { called.push(id); throw problem('signin'); }, { ...clock(), concurrency: 1 });
    expect(called).toEqual(['c1']);
    expect(r.stopped?.code).toBe('signin');
    expect(r.failed.map((f) => f.id)).toEqual(ids(6));
    expect(r.failed.every((f) => f.error?.message === 'signin happened')).toBe(true);
  });

  it('stops when the address is blocked or the server has no room to save', async () => {
    for (const code of ['blocked', 'save_failed']) {
      const called: string[] = [];
      const r = await B.run(ids(6), async (id) => { called.push(id); throw problem(code); }, { ...clock(), concurrency: 1 });
      expect(called).toEqual(['c1']);
      expect(r.stopped?.code).toBe(code);
      expect(r.failed.map((f) => f.id)).toEqual(ids(6));
    }
  });

  // A clock whose sleeps wake in time order, so cards waiting side by side see the same time pass.
  const sharedClock = () => {
    const c = { t: 0 };
    let waiting: { at: number; wake(): void }[] = [];
    let ticking = false;
    const tick = () => {
      if (ticking || !waiting.length) return;
      ticking = true;
      setImmediate(() => {
        ticking = false;
        waiting.sort((a, b) => a.at - b.at);
        const next = waiting.shift();
        if (next) { c.t = Math.max(c.t, next.at); next.wake(); }
        tick();
      });
    };
    return { c, now: () => c.t, sleep: (ms: number) => new Promise<void>((wake) => { waiting.push({ at: c.t + ms, wake }); tick(); }) };
  };

  it('saves 300 cards under the server\'s default limits without getting the address blocked', async () => {
    const k = sharedClock();
    const security = new Security({}, undefined, k.now);
    let refused = 0;
    const r = await B.run(ids(300), async () => {
      try {
        security.check('ip', '203.0.113.5', '203.0.113.5');
        security.check('user', 'm1', '203.0.113.5');
        security.check('mutations', 'm1', '203.0.113.5', 'changes');
      } catch (e) {
        refused++;
        const h = e as HttpError;
        throw problem(h.code, { retryAfter: h.retryAfter });
      }
    }, k);
    expect(r.saved).toHaveLength(300);
    expect(refused).toBeGreaterThan(0);
    expect(security.isBanned('203.0.113.5')).toBe(false);
  });

  it('says how far it is and what did not save', () => {
    expect(B.progressText(120, 312)).toBe('Saving 120 of 312…');
    expect(B.partialText(300, 312, 12, { message: 'Couldn\'t reach the server' })).toBe('Saved 300 of 312. 12 didn\'t save: Couldn\'t reach the server');
    expect(B.partialText(300, 312, 12, null)).toBe('Saved 300 of 312. 12 didn\'t save.');
  });

  it('uses the words of the action that was run', () => {
    const words = { doing: 'Deleting', did: 'Deleted', not: "couldn't be deleted" };
    expect(B.progressText(3, 5, words)).toBe('Deleting 3 of 5…');
    expect(B.partialText(3, 5, 2, null, words)).toBe("Deleted 3 of 5. 2 couldn't be deleted.");
    const boom = problem('invalid_argument');
    const again = B.retryJob({ ids: ids(2), total: 2, words }, { saved: ['c1'], failed: [{ id: 'c2', error: boom }], stopped: null });
    expect(again?.text).toBe("Deleted 1 of 2. 1 couldn't be deleted: invalid_argument happened");
  });

  it('keeps starts apart by the spacing even when several cards wait on the same slot', async () => {
    const k = clock();
    const starts: number[] = [];
    let limited = 2;
    const r = await B.run(ids(6), async () => { starts.push(k.c.t); if (limited-- > 0) throw problem('rate_limited', { retryAfter: 1 }); }, { ...k, concurrency: 2 });
    expect(r.saved).toEqual(ids(6));
    const after = starts.slice(2).sort((a, b) => a - b);
    for (let i = 1; i < after.length; i++) expect(after[i] - after[i - 1]).toBeGreaterThanOrEqual(260);
  });

  it('sends nothing more from a card that was waiting when another hit a fatal error', async () => {
    const k = clock();
    const called: string[] = [];
    const r = await B.run(['a', 'b'], async (id) => {
      called.push(id);
      if (id === 'a') throw problem('rate_limited', { retryAfter: 5 });
      throw problem('forbidden');
    }, { ...k, concurrency: 2 });
    expect(called).toEqual(['a', 'b']);
    expect(r.stopped?.code).toBe('forbidden');
    expect(r.saved).toEqual([]);
    expect(r.failed.map((f) => [f.id, f.error?.code])).toEqual([['a', 'forbidden'], ['b', 'forbidden']]);
  });

  it('with one at a time, starts a card only after the one before has settled, retries included', async () => {
    const k = clock();
    const log: string[] = [];
    let flaky = 2;
    const r = await B.run(ids(3), async (id) => {
      log.push(`start ${id}`);
      await new Promise((ok) => setTimeout(ok, 1));
      log.push(`end ${id}`);
      if (id === 'c1' && flaky-- > 0) throw problem('unavailable');
    }, { ...k, concurrency: 1 });
    expect(r.saved).toEqual(ids(3));
    expect(log).toEqual(['c1', 'c1', 'c1', 'c2', 'c3'].flatMap((id) => [`start ${id}`, `end ${id}`]));
  });

  it('keeps the job\'s other fields for trying again', () => {
    const words = { doing: 'Putting back', did: 'Put back', not: "weren't put back" };
    const form = {};
    const job = { ids: ids(2), total: 2, words, form, concurrency: 1 };
    const again = B.retryJob(job, { saved: ['c1'], failed: [{ id: 'c2', error: problem('invalid_argument') }], stopped: null });
    expect(again?.job).toEqual({ ...job, ids: ['c2'], savedBefore: 1 });
    expect((again?.job as typeof job).form).toBe(form);
  });

  it('builds the retry from what was left, and says why', () => {
    const job = { ids: ids(4), total: 4 };
    const boom = problem('invalid_argument');
    expect(B.retryJob(job, { saved: ids(4), failed: [], stopped: null })).toBeNull();
    const a = B.retryJob(job, { saved: ['c1', 'c3'], failed: [{ id: 'c2', error: boom }, { id: 'c4', error: null }], stopped: null });
    expect(a?.left).toEqual(['c2', 'c4']);
    expect(a?.job).toEqual({ ids: ['c2', 'c4'], total: 4, savedBefore: 2 });
    expect(a?.error).toBe(boom);
    expect(a?.text).toBe("Saved 2 of 4. 2 didn't save: invalid_argument happened");
    // a second round counts from every card chosen, not just the ones sent again
    const b = B.retryJob(a!.job, { saved: ['c2'], failed: [{ id: 'c4', error: boom }], stopped: null });
    expect(b?.job).toEqual({ ids: ['c4'], total: 4, savedBefore: 3 });
    expect(b?.text).toBe("Saved 3 of 4. 1 didn't save: invalid_argument happened");
    const big = B.retryJob({ ids: ids(12), total: 312, savedBefore: 300 }, { saved: ids(10), failed: [{ id: 'c11', error: boom }, { id: 'c12', error: boom }], stopped: null });
    expect(big?.text).toBe("Saved 310 of 312. 2 didn't save: invalid_argument happened");
    const stop = problem('forbidden');
    expect(B.retryJob(job, { saved: [], failed: [{ id: 'c1', error: boom }], stopped: stop })?.error).toBe(stop);
  });
});
