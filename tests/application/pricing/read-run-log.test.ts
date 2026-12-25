import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { ReadRunLog } from '#application/pricing/read-run-log.ts';
import { Logger } from '#infrastructure/logging/logger.ts';
import { setUp } from './fixtures.ts';

describe('the run’s log', () => {
  it('reads the pricing and server lines of the last run', () => {
    const t = setUp();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-runlog-'));
    after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const log = new Logger({ dir, stdout: false, now: () => new Date(t.clock.at) });
    log.info('pricing', 'in');
    log.info('http', 'not this one');
    t.runs.state = { lastRun: { startedAt: '2026-10-03T16:00:00.000Z', finishedAt: '2026-10-03T16:05:00.000Z' } };
    const read = new ReadRunLog({ runs: t.runs, log, clock: t.deps.clock }).execute();
    assert.deepEqual([read.from, read.to], ['2026-10-03T15:59:00.000Z', '2026-10-03T16:06:00.000Z']);
    assert.deepEqual(read.entries.map((e) => e.msg), ['in']);
  });
});
