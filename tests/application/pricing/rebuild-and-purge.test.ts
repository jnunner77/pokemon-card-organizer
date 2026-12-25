import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PurgePriceCharting } from '#application/pricing/purge-pricecharting.ts';
import { RebuildPastPrices } from '#application/pricing/rebuild-past-prices.ts';
import { card, holding, setUp, until } from './fixtures.ts';

const entry = { type: 'market', amount: 14, currency: 'CAD', date: '2026-10-01', auto: true, usd: 10, where: 'Blend', quotes: { pricecharting: 10, tcgplayer: 12 } };

function rebuild() {
  const t = setUp();
  const copies: string[] = [];
  const use = new RebuildPastPrices({ ...t.deps, keepCopy: async (actor) => (copies.push(actor), 'copy.json') });
  t.ledger.seed('cards', 'a', card({ prices: [entry] }));
  return { t, use, copies };
}

describe('rebuilding the past daily prices', () => {
  it('previews without saving, then saves after keeping a copy', async () => {
    const { t, use, copies } = rebuild();
    const preview = await use.execute({ actor: 'justin', apply: false });
    assert.ok(preview.ok);
    assert.deepEqual([preview.value.cards, preview.value.copy, copies.length], [1, null, 0]);
    const done = await use.execute({ actor: 'justin', apply: true });
    assert.ok(done.ok);
    assert.equal(done.value.copy, 'copy.json');
    assert.partialDeepStrictEqual(t.ledger.tables.cards.get('a'), { prices: [{ usd: 11, amount: 15.4 }] });
    const again = await use.execute({ actor: 'justin', apply: true });
    assert.ok(again.ok);
    assert.deepEqual([again.value.copy, copies.length], [null, 1]);
  });

  it('is refused while an update runs, and says when the copy failed', async () => {
    const { t, use } = rebuild();
    const held = holding(t);
    const run = t.run.execute('manual');
    await until(() => held.waiting() > 0);
    assert.deepEqual(await use.execute({ actor: 'justin', apply: true }), { ok: false, error: { code: 'UPDATE_RUNNING' } });
    held.release();
    await run;
    t.ledger.seed('cards', 'a', card({ prices: [entry] }));
    const failing = new RebuildPastPrices({ ...t.deps, keepCopy: async () => Promise.reject(new Error('disk full')) });
    assert.deepEqual(await failing.execute({ actor: 'justin', apply: true }), { ok: false, error: { code: 'NOT_SAVED', message: 'disk full' } });
  });
});

describe('purging PriceCharting’s data', () => {
  it('forgets the token, changes the cards and discards its pictures', async () => {
    const t = setUp();
    const forgotten: string[] = [];
    t.pictures.ids.add('img');
    t.ledger.seed('cards', 'a', card({ officialImageId: 'img', pricing: { source: 'pricecharting', id: '100', imageUrl: 'https://www.pricecharting.com/a.jpg' }, prices: [entry] }));
    const use = new PurgePriceCharting({ ...t.deps, priceChartingToken: { clear: () => void forgotten.push('token') }, priceChartingAccount: { forget: () => void forgotten.push('account') } });
    const done = await use.execute({ actor: 'justin' });
    assert.deepEqual(done, { ok: true, value: { cards: 1, prices: 1, removed: 0, pictures: 1 } });
    assert.deepEqual(forgotten, ['token', 'account']);
    assert.deepEqual(t.pictures.discarded, ['img']);
    assert.ok('priceMethod' in t.runs.state);
  });
});
