import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { NodeScheduler } from '#infrastructure/node-scheduler.ts';

describe('repeating work', () => {
  it('runs every so often until stopped', () => {
    mock.timers.enable({ apis: ['setInterval'] });
    try {
      let runs = 0;
      const stop = new NodeScheduler().every(1000, () => runs++);
      mock.timers.tick(3000);
      assert.equal(runs, 3);
      stop();
      mock.timers.tick(3000);
      assert.equal(runs, 3);
    } finally {
      mock.timers.reset();
    }
  });
});
