import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { StorePriceRuns } from '#infrastructure/json-store/price-runs.ts';
import { Store } from '#infrastructure/json-store/store.ts';

describe('the price update’s state in the store', () => {
  it('is saved at once as settings/pricing, keeping fields it doesn’t know', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-runs-'));
    after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const store = new Store(dir);
    store.set('settings', 'pricing', { extra: 'kept' });
    const repository = new StorePriceRuns(store);
    const runs = repository.load();
    runs.start({ startedAt: '2026-10-03T16:00:00.000Z', reason: 'manual', scope: 'all', total: 2 });
    repository.save(runs);
    assert.partialDeepStrictEqual(store.get('settings', 'pricing'), { extra: 'kept', running: true, total: 2 });
    assert.partialDeepStrictEqual(new Store(dir).get('settings', 'pricing'), { running: true });
  });
});
