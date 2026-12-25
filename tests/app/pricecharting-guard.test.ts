import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { expect } from './support/expect.ts';
import { Logger } from '../../src/infrastructure/logging/logger.ts';
import { SourcePaused as Paused } from '../../src/application/pricing/errors.ts';
import { PriceCharting } from '../../src/infrastructure/pricing/pricecharting.ts';
import { type Fetcher, retryPolicy } from '../../src/infrastructure/http/get.ts';

// The price update keeps to the guard on PriceCharting's API (its own rules are covered in
// tests/infrastructure/pricing/pricecharting-guard.test.ts).

retryPolicy.baseMs = 1;
const PRODUCT = { status: 'success', id: '100', 'product-name': 'Lapras #131', 'console-name': 'Pokemon 30th Celebration', 'loose-price': 1320 };

let dir: string;
let clock: number;
let log: Logger;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-pc-'));
  clock = Date.parse('2026-10-03T12:00:00Z');
  log = new Logger({ stdout: false, now: () => new Date(clock) });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A PriceCharting that answers from `answer` (a status, or a Response), recording when each request came. */
function net(answer: (n: number) => number | Response = () => 200) {
  const at: number[] = [];
  const fetcher: Fetcher = async () => {
    at.push(Date.now());
    const a = answer(at.length);
    if (a instanceof Response) return a;
    return a === 200 ? Response.json(PRODUCT) : Response.json({ status: 'error', 'error-message': `answered ${a}` }, { status: a });
  };
  return { fetcher, at };
}
const pc = (n: ReturnType<typeof net>, o: Partial<ConstructorParameters<typeof PriceCharting>[0]> = {}) =>
  new PriceCharting({ token: () => 'test-token', fetcher: n.fetcher, gapMs: 0, log, now: () => clock, usageFile: path.join(dir, 'usage.json'), ...o });

describe('the price update and a paused PriceCharting', () => {
  it('doesn’t ask PriceCharting while it’s paused, and says why', async () => {
    const { PriceUpdater } = await import('./support/price-updater.ts');
    const { Store } = await import('../../src/infrastructure/json-store/store.ts');
    const { PhotoFiles: Assets } = await import('../../src/infrastructure/photos/photo-files.ts');
    const n = net(() => 429);
    const api = pc(n);
    await expect(api.product('100')).rejects.toBeInstanceOf(Paused);
    const u = new PriceUpdater({ store: new Store(dir), assets: new Assets(dir), fetcher: n.fetcher, now: () => new Date(clock), delayMs: 0, pricecharting: api });
    expect(u.siteOut('pricecharting')).toMatch(/^PriceCharting said too many requests \(429\).*TCGplayer gives prices meanwhile\.$/);
    expect(u.siteOut('tcgplayer')).toBeNull();
  });
});
