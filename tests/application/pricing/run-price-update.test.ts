import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SourceRefused } from '#application/pricing/errors.ts';
import { card, product, setUp } from './fixtures.ts';

describe('a price update run', () => {
  it('prices every card, saving its progress and summary, and pauses a second between cards', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'a', card());
    t.ledger.seed('cards', 'off', card({ pricing: { source: 'off' } }));
    t.ledger.seed('cards', 'sold', card({ status: 'sold' }));
    const s = await t.run.execute('manual');
    assert.deepEqual(s.counts, { updated: 1, needsMatch: 0, noPrice: 0, noPicture: 0, failed: 0, skipped: 1, off: 1 });
    assert.deepEqual([s.rate, s.rateDate, s.scope], [1.4, '2026-10-02', 'all']);
    assert.deepEqual(t.scheduler.pauses, [1000]);
    assert.partialDeepStrictEqual(t.ledger.tables.cards.get('a'), { prices: [{ id: 'entry1', amount: 14, usd: 10 }] });
    assert.partialDeepStrictEqual(t.ledger.tables.settings.get('main'), { usdToCad: 1.4, usdToCadSource: 'Bank of Canada' });
    assert.partialDeepStrictEqual(t.runs.state, { running: false, done: 3, total: 3, current: null, lastRun: { counts: { updated: 1 } } });
    assert.equal(t.current.running, false);
    assert.deepEqual(t.scheduler.repeating, []);
    assert.equal(t.catalog.resets, 1);
  });

  it('prices only, or pictures only the cards that need one, without asking the exchange rate', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'a', card({ pricing: { source: 'tcgplayer', id: '7' } }));
    t.ledger.seed('cards', 'b', card({ pricing: { source: 'tcgplayer', id: '8' }, officialImageId: 'have' }));
    t.pictures.ids.add('have');
    t.rates.failure = new Error('not asked');
    const s = await t.run.execute('manual', 'pictures');
    assert.equal(s.counts.updated, 1);
    assert.equal(t.runs.state['total'], 1);
    assert.equal(s.rate, 1.37);
    assert.ok(t.runs.state['lastPictureRun']);
    assert.equal(t.runs.state['lastRun'], undefined);
    t.rates.failure = null;
    await t.run.execute('manual', 'prices');
    assert.equal(t.pictures.downloaded.length, 1);
  });

  it('passes force to the details lookup, and joins a run already going', async () => {
    const asked: unknown[] = [];
    const t = setUp({ details: { execute: async (input) => (asked.push(input), 'skipped') } });
    t.ledger.seed('cards', 'a', card());
    const first = t.run.execute('manual', 'all', true);
    assert.equal(t.run.execute('schedule'), first);
    await first;
    assert.deepEqual(asked, [{ cardId: 'a', force: true }]);
    assert.equal(t.current.scope, null);
  });

  it('leaves a site that refuses alone for the rest of the run', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'a', card());
    t.ledger.seed('cards', 'b', card());
    t.pc.onAsk = () => {
      if (t.pc.asked.at(-1) !== 'guide') throw new SourceRefused('PriceCharting refused the token.');
    };
    const s = await t.run.execute('manual');
    assert.equal(s.counts.failed, 2);
    assert.equal(s.sitesOut?.pricecharting, 'PriceCharting refused the token. TCGplayer gave prices meanwhile.');
    assert.equal(t.pc.asked.filter((q) => q.startsWith('product')).length, 1);
  });

  it('trips a site that keeps failing, and lists what failed', async () => {
    const t = setUp({ breakerAfter: 2 });
    for (const id of ['a', 'b', 'c']) t.ledger.seed('cards', id, card({ pricing: { source: 'pricecharting', id } }));
    t.pc.products.set('a', product('a'));
    t.pc.onAsk = () => {
      if (t.pc.asked.at(-1) !== 'guide') throw new Error('down');
    };
    const s = await t.run.execute('manual');
    assert.match(s.sitesOut?.pricecharting ?? '', /kept failing/);
    assert.deepEqual(s.errors[0], { card: 'Lapras 30th Celebration 131/128', error: 'down' });
  });

  it('skips a card deleted meanwhile', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'a', card());
    t.ledger.seed('cards', 'b', card());
    t.pc.onAsk = () => void t.ledger.tables.cards.delete('b');
    const s = await t.run.execute('manual');
    assert.deepEqual([s.counts.updated, s.counts.skipped], [1, 1]);
  });
});
