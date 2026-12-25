import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { repriced, thinAutoPrices } from '#domain/pricing/daily-entries.ts';
import { PagePriceBlend } from '#infrastructure/pricing/page-price-blend.ts';

const blend = new PagePriceBlend();
const auto = (date: string) => ({ date, auto: true });

describe('the daily price entries', () => {
  it('replace today’s, keep recent ones and one a week before that', () => {
    const prices = [auto('2026-09-01'), auto('2026-09-03'), auto('2026-09-08'), auto('2026-10-02'), auto('2026-10-03'), { date: '2026-09-02', auto: false }, { auto: true }];
    assert.deepEqual(thinAutoPrices(prices, '2026-10-03', '2026-10-01'), [auto('2026-09-03'), auto('2026-09-08'), auto('2026-10-02'), { date: '2026-09-02', auto: false }]);
  });

  it('are worked out again at their own day’s rate', () => {
    const entry = { amount: 14, usd: 10, where: 'PriceCharting', note: 'old' };
    const again = repriced(blend, entry, { tcgplayer: 20 }, blend.settings(null), 'why');
    assert.deepEqual(again, { ...entry, quotes: { tcgplayer: 20 }, usd: 20, where: 'TCGplayer', amount: 28, note: 'Daily update · TCGplayer US$20.00 at 1.4000 (why)' });
    assert.equal(repriced(blend, { amount: 14 }, { tcgplayer: 20 }, blend.settings(null), 'why'), null);
    assert.equal(repriced(blend, entry, {}, blend.settings(null), 'why'), null);
  });
});
