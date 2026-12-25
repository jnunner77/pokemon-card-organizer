import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { expect } from './support/expect.ts';
import { PhotoFiles as Assets } from '../../src/infrastructure/photos/photo-files.ts';
import { AdminFile as Config } from '../../src/infrastructure/admin/admin-file.ts';
import { Store } from '../../src/infrastructure/json-store/store.ts';
import { PagePriceBlend } from '../../src/infrastructure/pricing/page-price-blend.ts';
import { PriceCharting } from '../../src/infrastructure/pricing/pricecharting.ts';
import { parseProduct } from '../../src/infrastructure/pricing/pricecharting-product.ts';
import { sealedCandidates } from '../../src/domain/pricing/pricecharting.ts';
import { type Fetcher, retryPolicy } from '../../src/infrastructure/http/get.ts';
import { TCGCSV_JAPANESE } from '../../src/infrastructure/catalog/tcgcsv.ts';
import { withPriceLinks } from './support/price-links.ts';
import { TcgCsv } from './support/tcgcsv.ts';
import { NO_TOKEN, PriceUpdater } from './support/price-updater.ts';

retryPolicy.baseMs = 1;

const blend = () => new PagePriceBlend();
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a box image')]);

/** tcgcsv.com with an English and a Japanese set, each with a booster box (and the English one a card). */
const CATALOG: Record<string, Record<string, unknown[]>> = {
  '3': {
    groups: [{ groupId: 1, name: 'SV08: Surging Sparks', abbreviation: 'SSP', publishedOn: '2024-11-08T00:00:00' }],
    '1/products': [
      { productId: 111, groupId: 1, name: 'Surging Sparks Booster Box' },
      { productId: 112, groupId: 1, name: 'Surging Sparks Elite Trainer Box' },
      { productId: 113, groupId: 1, name: 'Pikachu ex - 057/191', extendedData: [{ name: 'Number', value: '057/191' }] },
    ],
    '1/prices': [
      { productId: 111, subTypeName: 'Normal', marketPrice: 150 },
      { productId: 112, subTypeName: 'Normal', marketPrice: null },
      { productId: 113, subTypeName: 'Holofoil', marketPrice: 10 },
    ],
  },
  '85': {
    groups: [{ groupId: 2, name: 'SV7: Stellar Miracle', abbreviation: 'SV7', publishedOn: '2024-09-13T00:00:00' }],
    '2/products': [{ productId: 222, groupId: 2, name: 'Stellar Miracle Booster Box' }],
    '2/prices': [{ productId: 222, subTypeName: 'Normal', marketPrice: 80 }],
  },
};

/** PriceCharting's products: a booster box with a price, one without, a card, and a sealed ETB. */
const PC: Record<string, Record<string, unknown>> = {
  '7001': { id: '7001', 'product-name': 'Surging Sparks Booster Box', 'console-name': 'Pokemon Surging Sparks', 'loose-price': 14000 },
  '7002': { id: '7002', 'product-name': 'Surging Sparks Elite Trainer Box', 'console-name': 'Pokemon Surging Sparks' },
};
const PC_SEARCH = [
  { id: '7100', 'product-name': 'Pikachu ex #57', 'console-name': 'Pokemon Surging Sparks', 'loose-price': 1000 },
  { id: '7003', 'product-name': 'Surging Sparks Sticker', 'console-name': 'Pokemon Surging Sparks', 'loose-price': 100 },
  PC['7001'],
  PC['7002'],
];

function net(o: { down?: boolean; pc?: 'down' | Record<string, () => Response> } = {}) {
  const urls: string[] = [];
  const fetcher: Fetcher = async (input, init) => {
    const url = String(input);
    urls.push(url);
    const m = /tcgplayer\/(\d+)\/(groups|\d+\/(?:products|prices))$/.exec(url);
    if (m) {
      if (o.down) return new Response('', { status: 503 });
      const results = CATALOG[m[1]]?.[m[2]];
      return results ? Response.json({ success: true, results }) : new Response('not found', { status: 404 });
    }
    if (url.includes('pricecharting.com')) {
      if (o.pc === 'down') return new Response('', { status: 503 });
      const over = typeof o.pc === 'object' ? Object.entries(o.pc).find(([k]) => url.includes(k)) : undefined;
      if (over) return over[1]();
      const body = new URLSearchParams(String(init?.body ?? ''));
      if (url.includes('/api/products')) return Response.json({ status: 'success', products: PC_SEARCH });
      if (url.includes('/api/product')) {
        const p = PC[body.get('id') ?? ''];
        return p ? Response.json({ ...p, status: 'success' }) : Response.json({ status: 'error', 'error-message': 'No such product' }, { status: 404 });
      }
      return new Response('not found', { status: 404 });
    }
    if (url.includes('bankofcanada.ca')) return Response.json({ observations: [{ d: '2026-10-02', FXUSDCAD: { v: '1.4' } }] });
    if (url.includes('tcgplayer-cdn.tcgplayer.com') && url.endsWith('_in_1000x1000.jpg')) return new Response(new Uint8Array(JPEG), { headers: { 'Content-Type': 'image/jpeg' } });
    return new Response('not found', { status: 404 });
  };
  return { fetcher, urls };
}

describe('the daily update for sealed items', () => {
  let dir: string;
  let store: Store;
  let assets: Assets;
  const box = {
    name: 'Surging Sparks Booster Box',
    kind: 'sealed',
    sealedType: 'booster-box',
    language: 'English',
    set: 'Surging Sparks',
    status: 'binder',
    prices: [],
    pricing: { source: 'tcgplayer', id: '111', groupId: 1, linkedBy: 'user', title: 'Surging Sparks Booster Box' },
  };
  const updater = (n: ReturnType<typeof net>, o: { token?: string | null; method?: 'blend' | 'highest' | 'pricecharting' } = {}) => {
    const config = new Config(dir);
    if (o.method) config.set({ priceMethod: { method: o.method, weights: { pricecharting: 50, tcgplayer: 50 }, tolerance: 25 } });
    return withPriceLinks(new PriceUpdater({
      store, assets, fetcher: n.fetcher, now: () => new Date('2026-10-03T15:00:00Z'), delayMs: 0, timeZone: 'America/Vancouver', config,
      pricecharting: new PriceCharting({ token: () => (o.token === undefined ? 'tok' : o.token), fetcher: n.fetcher, gapMs: 0 }),
      tcgcsv: new TcgCsv({ fetcher: n.fetcher, gapMs: 0 }),
      tcgcsvJapanese: new TcgCsv({ fetcher: n.fetcher, gapMs: 0, category: TCGCSV_JAPANESE }),
    }), store);
  };
  const withPc = (id = '7001', extra: Record<string, unknown> = {}) => ({ ...box, pricing: { ...box.pricing, pair: { source: 'pricecharting', id, url: '', title: 'Surging Sparks Booster Box', set: 'Pokemon Surging Sparks', linkedBy: 'user', ...extra } } });
  const pcCalls = (n: ReturnType<typeof net>) => n.urls.filter((u) => u.includes('pricecharting.com'));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-sealed-'));
    store = new Store(dir);
    assets = new Assets(dir);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("logs TCGplayer's market price in CAD and saves its picture, asking only TCGplayer", async () => {
    store.set('cards', 's', box);
    const n = net();
    expect(await updater(n).updateCard('s')).toBe('updated');
    const c = store.get('cards', 's')!;
    expect(c.prices).toEqual([expect.objectContaining({ type: 'market', currency: 'CAD', usd: 150, amount: 205.5, auto: true, quotes: { tcgplayer: 150 }, where: 'TCGplayer' })]);
    expect(c.officialImageId).toBeTruthy();
    expect(c.pricing).toMatchObject({ source: 'tcgplayer', id: '111', groupId: 1, linkedBy: 'user', error: null });
    expect(n.urls.every((u) => u.includes('tcgcsv.com') || u.includes('tcgplayer-cdn') || u.includes('bankofcanada'))).toBe(true);
    expect(n.urls.some((u) => /tcgdex|pricecharting/.test(u))).toBe(false);
  });

  it('prices a Japanese item from the Japanese catalog', async () => {
    store.set('cards', 'j', { ...box, language: 'Japanese', pricing: { ...box.pricing, id: '222', groupId: 2 } });
    const n = net();
    expect(await updater(n).updateCard('j')).toBe('updated');
    expect(store.get('cards', 'j')!.prices).toEqual([expect.objectContaining({ usd: 80, amount: 109.6 })]);
    expect(n.urls.filter((u) => u.includes('tcgcsv.com')).every((u) => u.includes('/tcgplayer/85/'))).toBe(true);
  });

  it('says so when TCGplayer has no market price, and logs nothing', async () => {
    store.set('cards', 's', { ...box, pricing: { ...box.pricing, id: '112' } });
    expect(await updater(net()).updateCard('s')).toBe('noPrice');
    const c = store.get('cards', 's')!;
    expect(c.prices).toEqual([]);
    expect(c.pricing).toMatchObject({ id: '112', groupId: 1, error: 'TCGplayer has no market price for this product today.' });
  });

  it('skips an item that was never linked to a product, or is sold, and keeps its link when tcgcsv.com is down', async () => {
    store.set('cards', 'unlinked', { ...box, pricing: undefined });
    store.set('cards', 'nogroup', { ...box, pricing: { source: 'tcgplayer', id: '111' } });
    store.set('cards', 'sold', { ...box, status: 'sold' });
    const u = updater(net());
    expect(await u.updateCard('unlinked')).toBe('skipped');
    expect(await u.updateCard('nogroup')).toBe('skipped');
    expect(store.get('cards', 'nogroup')!.pricing).toMatchObject({ id: '111', error: expect.stringContaining('Not linked to a TCGplayer product') });
    expect(await u.updateCard('sold')).toBe('skipped');
    expect(store.get('cards', 'sold')!.prices).toEqual([]);
    store.set('cards', 'down', box);
    expect(await updater(net({ down: true })).updateCard('down')).toBe('failed');
    expect(store.get('cards', 'down')!.pricing).toMatchObject({ source: 'tcgplayer', id: '111', groupId: 1, error: expect.any(String) });
    expect(store.get('cards', 'down')!.prices).toEqual([]);
  });

  it('says the catalog is not used, not that the item is unlinked, when its language has no catalog', async () => {
    store.set('cards', 'j', { ...box, language: 'Japanese' });
    const n = net();
    const noJa = new PriceUpdater({ store, assets, fetcher: n.fetcher, now: () => new Date('2026-10-03T15:00:00Z'), delayMs: 0, timeZone: 'America/Vancouver', tcgcsv: new TcgCsv({ fetcher: n.fetcher, gapMs: 0 }) });
    expect(await noJa.updateCard('j')).toBe('skipped');
    expect(store.get('cards', 'j')!.pricing).toMatchObject({ id: '111', groupId: 1, error: "TCGplayer's Japanese catalog isn't used on this server, so this item isn't priced." });
  });

  it("keeps the product it was added with, and won't be given another", async () => {
    store.set('cards', 's', box);
    const u = updater(net());
    await u.updateCard('s');
    await u.updateCard('s');
    expect(store.get('cards', 's')!.pricing).toMatchObject({ source: 'tcgplayer', id: '111', groupId: 1, linkedBy: 'user' });
    await expect(u.link('s', { source: 'pricecharting', id: '/game/x', url: '', title: 'x', set: 'y' })).rejects.toThrow(/keeps the TCGplayer product/);
    await expect(u.link('s', { source: 'auto' })).rejects.toThrow();
    expect(store.get('cards', 's')!.pricing).toMatchObject({ source: 'tcgplayer', id: '111', groupId: 1 });
  });

  it('is priced by the daily run next to a card', async () => {
    store.set('cards', 's', box);
    store.set('cards', 'c', { name: 'Pikachu ex', number: '057/191', set: 'Surging Sparks', setCode: 'SSP', language: 'English', status: 'binder', prices: [], binderId: 'b1', page: 1, slot: 1 });
    await updater(net()).runAll('manual');
    expect(store.get('cards', 's')!.prices).toEqual([expect.objectContaining({ usd: 150, amount: 210 })]);
    expect(store.get('cards', 'c')!.prices).toEqual([expect.objectContaining({ usd: 10, amount: 14 })]);
    expect(store.get('cards', 's')!.pricing).toMatchObject({ id: '111', groupId: 1 });
  });

  describe('with a PriceCharting product', () => {
    it("combines TCGplayer's and PriceCharting's prices by the price method, asking PriceCharting once", async () => {
      store.set('cards', 's', withPc());
      const n = net();
      expect(await updater(n).updateCard('s')).toBe('updated');
      const want = blend().price({ tcgplayer: 150, pricecharting: 140 }, null)!;
      const [e] = store.get('cards', 's')!.prices as { usd: number; where: string; quotes: unknown; amount: number }[];
      expect(e).toMatchObject({ usd: want.usd, where: want.where, quotes: { tcgplayer: 150, pricecharting: 140 }, amount: Math.round(want.usd * 1.37 * 100) / 100 });
      expect(pcCalls(n).filter((u) => u.includes('/api/product'))).toHaveLength(1);
      expect(store.get('cards', 's')!.pricing).toMatchObject({ error: null, groupId: 1, id: '111', pair: { id: '7001', error: null, checkedAt: expect.any(String) } });
    });

    it('uses the method the administrators chose', async () => {
      store.set('cards', 's', withPc());
      await updater(net(), { method: 'pricecharting' }).updateCard('s');
      expect(store.get('cards', 's')!.prices).toEqual([expect.objectContaining({ usd: 140, where: 'PriceCharting' })]);
    });

    it('prices from TCGplayer alone, and says why, without a token', async () => {
      store.set('cards', 's', withPc());
      const n = net();
      expect(await updater(n, { token: null }).updateCard('s')).toBe('updated');
      const c = store.get('cards', 's')!;
      expect(c.prices).toEqual([expect.objectContaining({ usd: 150, quotes: { tcgplayer: 150 } })]);
      expect(c.pricing).toMatchObject({ error: null, pair: { id: '7001', error: NO_TOKEN } });
      expect(pcCalls(n)).toEqual([]);
    });

    it('prices from TCGplayer alone when PriceCharting fails', async () => {
      store.set('cards', 's', withPc());
      expect(await updater(net({ pc: 'down' })).updateCard('s')).toBe('updated');
      const c = store.get('cards', 's')!;
      expect(c.prices).toEqual([expect.objectContaining({ usd: 150, quotes: { tcgplayer: 150 } })]);
      expect(c.pricing).toMatchObject({ pair: { id: '7001', error: expect.stringContaining('503') } });
    });

    it('says so when PriceCharting has no price, or no longer has the product', async () => {
      store.set('cards', 's', withPc('7002'));
      store.set('cards', 'g', withPc('9999'));
      const u = updater(net());
      expect(await u.updateCard('s')).toBe('updated');
      expect(store.get('cards', 's')!.pricing).toMatchObject({ pair: { id: '7002', error: 'PriceCharting has no price for this product today.' } });
      expect(await u.updateCard('g')).toBe('updated');
      expect(store.get('cards', 'g')!.prices).toEqual([expect.objectContaining({ usd: 150 })]);
      expect(store.get('cards', 'g')!.pricing).toMatchObject({ pair: { id: '9999', error: expect.stringMatching(/no product 9999 any more.*Change PriceCharting product/) } });
    });

    it("is priced from PriceCharting alone when TCGplayer has no price, and keeps TCGplayer's reason", async () => {
      store.set('cards', 's', { ...withPc(), pricing: { ...withPc().pricing, id: '112' } });
      expect(await updater(net()).updateCard('s')).toBe('updated');
      const c = store.get('cards', 's')!;
      expect(c.prices).toEqual([expect.objectContaining({ usd: 140, where: 'PriceCharting', quotes: { pricecharting: 140 } })]);
      expect(c.pricing).toMatchObject({ error: 'TCGplayer has no market price for this product today.' });
    });

    it('does not put back a PriceCharting product removed while a failing update was running', async () => {
      store.set('cards', 's', withPc());
      const n = net({ down: true, pc: 'down' });
      const inner = n.fetcher;
      const fetcher: Fetcher = async (input, init) => {
        if (String(input).includes('pricecharting.com')) {
          const c = store.get('cards', 's')!;
          store.update('cards', 's', { pricing: { ...(c.pricing as object), pair: null } });
        }
        return inner(input, init);
      };
      expect(await updater({ ...n, fetcher }).updateCard('s')).toBe('failed');
      expect((store.get('cards', 's')!.pricing as { pair?: unknown }).pair).toBeNull();
    });

    it('fails when neither site answers', async () => {
      store.set('cards', 's', withPc());
      expect(await updater(net({ down: true, pc: 'down' })).updateCard('s')).toBe('failed');
      expect(store.get('cards', 's')!.prices).toEqual([]);
      expect(store.get('cards', 's')!.pricing).toMatchObject({ groupId: 1, id: '111', error: expect.any(String), pair: { id: '7001', error: expect.any(String) } });
    });

    it("prices from the run's price guide without asking the product API", async () => {
      store.set('cards', 's', withPc());
      store.set('cards', 't', withPc());
      const guide = ['id,console-name,product-name,loose-price', '7001,Pokemon Surging Sparks,Surging Sparks Booster Box,$130.00'].join('\r\n');
      const n = net({ pc: { 'price-guide': () => new Response(guide, { headers: { 'Content-Type': 'text/csv' } }) } });
      await updater(n).runAll('manual');
      expect(store.get('cards', 's')!.prices).toEqual([expect.objectContaining({ quotes: { tcgplayer: 150, pricecharting: 130 } })]);
      expect(pcCalls(n).some((u) => u.includes('/api/product'))).toBe(false);
    });

    it("fills in the name of a product chosen by its id (a CSV import)", async () => {
      store.set('cards', 's', withPc('7001', { title: '', set: '' }));
      await updater(net()).updateCard('s');
      expect(store.get('cards', 's')!.pricing).toMatchObject({ pair: { id: '7001', title: 'Surging Sparks Booster Box', set: 'Pokemon Surging Sparks' } });
    });

    it('links the product to the same-product held items, not the sold or other ones, and removes it from them', async () => {
      store.set('cards', 'a', box);
      store.set('cards', 'b', box);
      store.set('cards', 'sold', { ...box, status: 'sold' });
      store.set('cards', 'other', { ...box, pricing: { ...box.pricing, id: '112' } });
      const u = updater(net());
      const r = await u.linkSealed('a', { id: '7001', title: 'Surging Sparks Booster Box', set: 'Pokemon Surging Sparks' });
      expect(r).toEqual({ outcome: 'updated', items: 2 });
      expect(store.get('cards', 'a')!.pricing).toMatchObject({ id: '111', groupId: 1, pair: { source: 'pricecharting', id: '7001', url: 'https://www.pricecharting.com/game/7001', linkedBy: 'user' } });
      expect(store.get('cards', 'b')!.pricing).toMatchObject({ pair: { id: '7001' } });
      expect((store.get('cards', 'sold')!.pricing as { pair?: unknown }).pair).toBeUndefined();
      expect((store.get('cards', 'other')!.pricing as { pair?: unknown }).pair).toBeUndefined();
      expect((store.get('cards', 'a')!.prices as unknown[]).length).toBe(1);
      expect(await u.linkSealed('b', null)).toMatchObject({ items: 2 });
      expect((store.get('cards', 'a')!.pricing as { pair?: unknown }).pair).toBeNull();
      expect(store.get('cards', 'b')!.pricing).toMatchObject({ id: '111', groupId: 1, pair: null });
      await expect(u.linkSealed('nope', null)).rejects.toThrow();
      await expect(u.linkSealed('sold', { id: '7001', title: 'x', set: 'y' })).rejects.toThrow(/sold or traded/);
      expect((store.get('cards', 'sold')!.pricing as { pair?: unknown }).pair).toBeUndefined();
    });

    it("takes PriceCharting's data out when purged, repricing from TCGplayer alone", async () => {
      store.set('cards', 's', withPc());
      const u = updater(net());
      await u.updateCard('s');
      await u.purgePriceCharting(() => {});
      const c = store.get('cards', 's')!;
      expect(c.pricing).toMatchObject({ id: '111', groupId: 1, pair: null });
      expect(c.prices).toEqual([expect.objectContaining({ usd: 150, where: 'TCGplayer', quotes: { tcgplayer: 150 } })]);
    });

    it('rebuilds past prices with both sources, keeping TCGplayer for a bracketed PriceCharting title', async () => {
      store.set('cards', 's', {
        ...withPc('7001', { title: 'Booster Box [Japanese]' }),
        prices: [{ id: 'p1', type: 'market', amount: 1, currency: 'CAD', date: '2026-10-01', auto: true, usd: 1, where: 'x', quotes: { tcgplayer: 100, pricecharting: 100 } }],
      });
      const u = updater(net());
      await u.rebuildPrices(true);
      expect(store.get('cards', 's')!.prices).toEqual([expect.objectContaining({ quotes: { tcgplayer: 100, pricecharting: 100 }, usd: 100 })]);
    });

    it('searches PriceCharting for products without a card number, boxes first, asking no card database', async () => {
      store.set('cards', 's', box);
      const n = net();
      const found = await updater(n).search(store.get('cards', 's')!, 'surging sparks box');
      expect(found.map((p) => p.id)).toEqual(['7001', '7002', '7003']);
      expect(n.urls.some((u) => /tcgdex/.test(u))).toBe(false);
      await expect(updater(n, { token: null }).search(store.get('cards', 's')!)).rejects.toThrow(NO_TOKEN);
    });
  });

  it('lists only sealed candidates', () => {
    const list = PC_SEARCH.map((p) => parseProduct(p));
    expect(sealedCandidates(list).map((p) => p.id)).toEqual(['7001', '7002', '7003']);
    expect(sealedCandidates(list, 1).map((p) => p.id)).toEqual(['7001']);
  });
});
