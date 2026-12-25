import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BankOfCanada } from '#infrastructure/pricing/bank-of-canada.ts';
import { PagePriceBlend } from '#infrastructure/pricing/page-price-blend.ts';
import { csvRows, parseCsv, PriceGuide } from '#infrastructure/pricing/price-guide.ts';
import { TcgdexPrices } from '#infrastructure/pricing/tcgdex-prices.ts';

describe("PriceCharting's price guide", () => {
  it('reads quoted fields', () => {
    assert.deepEqual(parseCsv('id,product-name\r\n1,"Lapras, ""the"" #131"\n'), [{ id: '1', 'product-name': 'Lapras, "the" #131' }]);
  });

  it('indexes products by id and number, skipping rows without an id', () => {
    const guide = new PriceGuide(csvRows('id,product-name,console-name,loose-price\n1,Lapras #131,Set,$21.08\n,Nothing,Set,\n'));
    assert.equal(guide.size, 1);
    assert.equal(guide.get('1')?.usd, 21.08);
    assert.deepEqual(guide.candidates({ name: 'Lapras', number: '131/128' }).map((p) => p.id), ['1']);
    assert.deepEqual(guide.candidates({ name: 'Lapras' }), []);
  });
});

describe("TCGdex's prices", () => {
  it('stops asking after failing three times, until reset', async () => {
    let calls = 0;
    const prices = new TcgdexPrices({
      fetcher: async () => {
        calls++;
        return new Response('', { status: 404 });
      },
    });
    for (let i = 0; i < 3; i++) await assert.rejects(prices.quote('a-1', {}), /answered 404/);
    await assert.rejects(prices.quote('a-1', {}), /Skipped: TCGdex kept failing/);
    assert.equal(calls, 3);
    prices.reset();
    await assert.rejects(prices.quote('a-1', {}), /answered 404/);
    assert.equal(calls, 4);
  });
});

describe("the Bank of Canada's rate", () => {
  const answering = (v: string) => new BankOfCanada(async () => Response.json({ observations: [{ d: '2026-10-16', FXUSDCAD: { v } }] }));

  it('is read with its date, and refused out of range', async () => {
    assert.deepEqual(await answering('1.3712').usdToCad(), { rate: 1.3712, date: '2026-10-16' });
    await assert.rejects(answering('42').usdToCad(), /missing or out of range/);
  });
});

describe("the page's price method", () => {
  const blend = new PagePriceBlend();
  const quotes = { pricecharting: 100, tcgplayer: 110 };
  const method = (m: 'blend' | 'highest' | 'pricecharting') => ({ method: m, weights: { pricecharting: 50, tcgplayer: 50 }, tolerance: 25 });

  it('blends, takes the highest, or PriceCharting first', () => {
    assert.equal(blend.price(quotes, method('blend'))?.usd, 105);
    assert.equal(blend.price(quotes, method('highest'))?.usd, 110);
    assert.equal(blend.price(quotes, method('pricecharting'))?.usd, 100);
  });

  it('leaves out a source beyond the tolerance, and takes a preference', () => {
    assert.equal(String(blend.price({ pricecharting: 100, tcgplayer: 200 }, method('blend'))?.out), 'tcgplayer');
    assert.equal(blend.price({ pricecharting: 100, tcgplayer: 200 }, method('blend'), 'tcgplayer')?.usd, 200);
    assert.equal(blend.price({}, method('blend')), null);
  });

  it('fills in the settings and names the methods', () => {
    assert.equal(blend.settings(null).method, 'blend');
    assert.equal(Object.keys(blend.names).join(), 'blend,highest,pricecharting');
  });
});
