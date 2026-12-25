import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ChooseProduct } from '#application/pricing/choose-product.ts';
import type { PriceLinkDeps } from '#application/pricing/deps.ts';
import { NoToken, ProductGone, SiteOut, SourcePaused, SourceRefused } from '#application/pricing/errors.ts';
import { LinkProduct } from '#application/pricing/link-product.ts';
import { LinkSealedProduct } from '#application/pricing/link-sealed-product.ts';
import { RefreshPrice } from '#application/pricing/refresh-price.ts';
import { SearchProducts } from '#application/pricing/search-products.ts';
import { SourceUnavailable } from '#application/catalog/ports.ts';
import type { PcProduct } from '#domain/pricing/pricecharting.ts';
import type { LedgerEvent } from '#domain/ledger/events.ts';
import { MemoryLedger } from '#infrastructure/memory/ledger.ts';
import { MemoryCardPrices } from '#infrastructure/memory/pricing.ts';

const NOW = new Date('2026-10-18T12:00:00.000Z');

function setUp({ off = false } = {}) {
  const ledger = new MemoryLedger();
  const prices = new MemoryCardPrices();
  const published: LedgerEvent[] = [];
  const logged: string[] = [];
  const deps: PriceLinkDeps = {
    cards: ledger.cards,
    unitOfWork: ledger.unitOfWork,
    clock: { now: () => NOW },
    events: { publish: async (e) => void published.push(...e) },
    log: { info: (m) => void logged.push(m), warn: (m) => void logged.push(m) },
    prices: off ? null : prices,
  };
  const link = new LinkProduct(deps);
  const sealed = new LinkSealedProduct(deps);
  return {
    ledger,
    prices,
    published,
    logged,
    link,
    sealed,
    choose: new ChooseProduct(deps, link, sealed),
    search: new SearchProducts(deps),
    refresh: new RefreshPrice(deps),
  };
}

const lapras = { name: 'Lapras', set: 'Scarlet & Violet 151', number: '131', status: 'binder', variant: '', pricing: { source: 'tcgplayer', id: '5', title: 'Lapras', linkedBy: 'auto' } };
const box = (over: Record<string, unknown> = {}) => ({ name: 'Booster Box', kind: 'sealed', status: 'binder', pricing: { source: 'tcgplayer', id: '9', groupId: 3 }, ...over });
const pcProduct = (id: string, title: string, number = ''): PcProduct => ({ source: 'pricecharting', id, url: '', title, set: 'Pokemon Set', number, usd: 1, thumb: null, grades: {}, released: null });
const pricing = (l: MemoryLedger, id: string) => l.tables.cards.get(id)?.['pricing'] as Record<string, unknown>;
const code = async (r: Promise<{ ok: boolean; error?: { code: string } }>) => (await r).error?.code;

describe('choosing a product for a card', () => {
  it('saves the change as one unit of work, logs the variant and prices the card', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'c1', lapras);
    const r = await t.choose.execute({ cardId: 'c1', choice: { source: 'pricecharting', id: '100', title: 'Lapras [Reverse Holo]' } });
    assert.ok(r.ok);
    assert.equal(r.value.outcome, 'updated');
    assert.equal(r.value.card['id'], 'c1');
    assert.equal(r.value.card['variant'], 'Reverse Holo');
    assert.equal(pricing(t.ledger, 'c1')['id'], '100');
    assert.equal(pricing(t.ledger, 'c1')['updatedAt'], undefined);
    assert.deepEqual(t.prices.updated, ['c1']);
    assert.deepEqual(t.logged, ['Lapras Scarlet & Violet 151 131: variant Reverse Holo from PriceCharting']);
    assert.equal(t.published.length, 1);
  });

  it('keeps a card on the watchlist in no binder watched', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'c1', { ...lapras, watchlist: true, placeholder: true, binderId: null, watch: { buy: 20 } });
    const r = await t.choose.execute({ cardId: 'c1', choice: { source: 'pricecharting', id: '100', title: 'Lapras' } });
    assert.ok(r.ok);
    const saved = t.ledger.tables.cards.get('c1');
    assert.equal(saved?.['watchlist'], true);
    assert.equal(saved?.['placeholder'], true);
    assert.deepEqual(saved?.['watch'], { buy: 20 });
    assert.equal(pricing(t.ledger, 'c1')['id'], '100');
  });

  it('turns pricing off without pricing it', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'c1', lapras);
    const r = await t.choose.execute({ cardId: 'c1', choice: { source: 'off' } });
    assert.ok(r.ok);
    assert.equal(r.value.outcome, 'off');
    assert.deepEqual(t.prices.updated, []);
  });

  it('answers the errors, saving nothing', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'c1', { ...lapras, pricing: { source: 'none' } });
    assert.equal(await code(t.choose.execute({ cardId: 'nope', choice: {} })), 'CARD_NOT_FOUND');
    assert.equal(await code(t.choose.execute({ cardId: 'a/b', choice: {} })), 'CARD_NOT_FOUND');
    assert.equal(await code(t.choose.execute({ cardId: 'c1', choice: {} })), 'INVALID_CHOICE');
    assert.equal(await code(t.choose.execute({ cardId: 'c1', choice: { pair: 'off' } })), 'NOT_MATCHED');
    const off = setUp({ off: true });
    off.ledger.seed('cards', 'c1', { ...lapras, pricing: { source: 'none' } });
    assert.equal(await code(off.choose.execute({ cardId: 'c1', choice: { pair: 'off' } })), 'NOT_MATCHED');
    assert.equal(await code(off.choose.execute({ cardId: 'c1', choice: { source: 'auto' } })), 'PRICES_OFF');
    assert.deepEqual(off.ledger.tables.cards.get('c1')?.['pricing'], { source: 'none' });
    assert.deepEqual(t.published, []);
  });
});

describe("a sealed item's product", () => {
  it('goes to every held copy, and not to sold ones', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'a', box());
    t.ledger.seed('cards', 'b', box());
    t.ledger.seed('cards', 'sold', box({ status: 'sold' }));
    t.ledger.seed('cards', 'other', box({ pricing: { source: 'tcgplayer', id: '9', groupId: 4 } }));
    const r = await t.choose.execute({ cardId: 'a', choice: { source: 'pricecharting', id: '100', title: 'Box' } });
    assert.ok(r.ok && 'items' in r.value);
    assert.equal(r.value.items, 2);
    assert.equal((pricing(t.ledger, 'b')['pair'] as Record<string, unknown>)['id'], '100');
    assert.equal(pricing(t.ledger, 'sold')['pair'], undefined);
    assert.equal(pricing(t.ledger, 'other')['pair'], undefined);
    assert.deepEqual(t.logged, ['Booster Box: PriceCharting product Box chosen for 2 sealed items']);
    const removed = await t.sealed.execute({ cardId: 'b', product: null });
    assert.ok(removed.ok);
    assert.equal(pricing(t.ledger, 'a')['pair'], null);
  });

  it('is refused for a card, a sold item and a server without prices', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'c1', lapras);
    t.ledger.seed('cards', 'sold', box({ status: 'traded' }));
    assert.equal(await code(t.sealed.execute({ cardId: 'c1', product: null })), 'CARD_NOT_FOUND');
    assert.equal(await code(t.sealed.execute({ cardId: 'sold', product: null })), 'SOLD_OR_TRADED');
    const off = setUp({ off: true });
    off.ledger.seed('cards', 'a', box());
    assert.equal(await code(off.sealed.execute({ cardId: 'a', product: null })), 'PRICES_OFF');
    assert.equal(off.ledger.tables.cards.get('a')?.['pricing'] && pricing(off.ledger, 'a')['pair'], undefined);
    assert.equal(await code(t.link.execute({ cardId: 'sold', choice: { source: 'auto' } })), 'SEALED_KEEPS_PRODUCT');
  });
});

describe('searching for a product', () => {
  it("ranks a card's candidates and adds the card database's product", async () => {
    const t = setUp();
    t.ledger.seed('cards', 'c1', lapras);
    t.prices.products = [pcProduct('1', 'Gyarados', '130'), pcProduct('2', 'Lapras', '131')];
    const r = await t.search.execute({ cardId: 'c1' });
    assert.ok(r.ok);
    assert.deepEqual(r.value.candidates.map((c) => c.id), ['2', '1']);
    assert.deepEqual(t.prices.searched, ['Lapras 131']);
  });

  it("leaves PriceCharting's products out when it fails for a card, but not for a sealed item", async () => {
    const t = setUp();
    t.ledger.seed('cards', 'c1', lapras);
    t.ledger.seed('cards', 's', box());
    t.prices.failure = new SiteOut('out');
    const card = await t.search.execute({ cardId: 'c1' });
    assert.ok(card.ok);
    assert.deepEqual(card.value.candidates, []);
    const sealed = await t.search.execute({ cardId: 's', query: ' etb ' });
    assert.deepEqual(sealed, { ok: false, error: { code: 'SITE_OUT', message: 'out' } });
    assert.equal(t.prices.searched.at(-1), 'etb');
  });

  it('answers a missing card before pricing being off', async () => {
    const off = setUp({ off: true });
    off.ledger.seed('cards', 'c1', lapras);
    assert.equal(await code(off.search.execute({ cardId: 'nope' })), 'CARD_NOT_FOUND');
    assert.equal(await code(off.search.execute({ cardId: 'c1' })), 'PRICES_OFF');
  });
});

describe('pricing a card now', () => {
  it('checks the watches only after a new price', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'c1', lapras);
    assert.ok((await t.refresh.execute({ cardId: 'c1' })).ok);
    t.prices.outcome = 'noPrice';
    assert.ok((await t.refresh.execute({ cardId: 'c1' })).ok);
    assert.equal(t.prices.checks, 1);
  });

  it('says why a source did not give what was asked, and throws anything else', async () => {
    const t = setUp();
    t.ledger.seed('cards', 'c1', lapras);
    const answers: [Error, string][] = [
      [new ProductGone('m'), 'PRODUCT_GONE'],
      [new SourceRefused('m'), 'SOURCE_REFUSED'],
      [new NoToken('m'), 'NO_TOKEN'],
      [new SourcePaused('m'), 'SITE_OUT'],
      [new SiteOut('m'), 'SITE_OUT'],
      [new SourceUnavailable('m'), 'SOURCE_UNAVAILABLE'],
    ];
    for (const [failure, expected] of answers) {
      t.prices.failure = failure;
      assert.equal(await code(t.refresh.execute({ cardId: 'c1' })), expected);
    }
    t.prices.failure = new Error('bug');
    await assert.rejects(t.refresh.execute({ cardId: 'c1' }), /bug/);
  });
});
