import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { FileTrafficMonitor } from '#infrastructure/traffic/traffic-file.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'traffic-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const usage = (over: boolean) => ({ month: '2027-01', usedBytes: 5, limitBytes: 10, over, checkedAt: '2027-01-01T00:00:00Z' });

/** A monitor over a fresh folder, with its timer in the test's hands. */
function setUp(first?: string) {
  const dir = fs.mkdtempSync(path.join(root, 'd-'));
  const file = path.join(dir, 'usage.json');
  const write = (text: string) => fs.writeFileSync(file, text);
  if (first !== undefined) write(first);
  const timers: { readonly ms: number; readonly job: () => void; stopped: boolean }[] = [];
  const monitor = new FileTrafficMonitor(dir, {
    every: (ms, job) => {
      const timer = { ms, job, stopped: false };
      timers.push(timer);
      return () => void (timer.stopped = true);
    },
  });
  let closings = 0;
  monitor.onClosed(() => closings++);
  return { monitor, file, write, timers, closings: () => closings };
}

describe('the traffic file', () => {
  it('is open while there is no file: nothing is counting', () => {
    const { monitor } = setUp();
    assert.equal(monitor.closed(), false);
  });

  it('is read when made, and again every five seconds until stopped', () => {
    const { monitor, write, timers, closings } = setUp(JSON.stringify(usage(false)));
    assert.equal(monitor.closed(), false);
    monitor.start();
    monitor.start();
    assert.deepEqual(timers.map((t) => t.ms), [5000]);
    write(JSON.stringify(usage(true)));
    timers[0]?.job();
    timers[0]?.job();
    assert.deepEqual([monitor.closed(), closings()], [true, 1]);
    monitor.stop();
    assert.equal(timers[0]?.stopped, true);
  });

  it('lets the last decision stand, however old it is, until the counter writes again', () => {
    const old = { ...usage(true), month: '2020-01', checkedAt: '2020-01-31T00:00:00Z' };
    const { monitor, write } = setUp(JSON.stringify(old));
    monitor.refresh();
    assert.equal(monitor.closed(), true);
    write(JSON.stringify(usage(false)));
    monitor.refresh();
    assert.equal(monitor.closed(), false);
  });

  it('starts closed after a restart past the limit', () => {
    assert.equal(setUp(JSON.stringify(usage(true))).monitor.closed(), true);
  });

  it('tells listeners each time it closes, until they stop listening', () => {
    const { monitor, write, closings } = setUp();
    let mine = 0;
    const stop = monitor.onClosed(() => mine++);
    for (const over of [true, false, true]) {
      write(JSON.stringify(usage(over)));
      monitor.refresh();
    }
    stop();
    for (const over of [false, true]) {
      write(JSON.stringify(usage(over)));
      monitor.refresh();
    }
    assert.deepEqual([mine, closings()], [2, 3]);
  });

  it('keeps the last answer for a file it cannot read or understand, and opens when it is gone', () => {
    const { monitor, file, write } = setUp(JSON.stringify(usage(true)));
    // Each would open it if it were believed: one bad field of the five is enough.
    const wrong = [{ month: 1 }, { usedBytes: -1 }, { limitBytes: '10' }, { over: 'false' }, { checkedAt: null }];
    for (const bad of ['', '{"over":', 'null', '[]', '{"over":false}', ...wrong.map((field) => JSON.stringify({ ...usage(false), ...field }))]) {
      write(bad);
      monitor.refresh();
      assert.deepEqual([bad, monitor.closed()], [bad, true]);
    }
    fs.rmSync(file);
    fs.mkdirSync(file);
    monitor.refresh();
    assert.equal(monitor.closed(), true);
    fs.rmdirSync(file);
    monitor.refresh();
    assert.equal(monitor.closed(), false);
  });
});
