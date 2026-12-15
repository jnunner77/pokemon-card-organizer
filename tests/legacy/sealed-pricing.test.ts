import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PhotoFiles as Assets } from '../../src/infrastructure/photos/photo-files.ts';
import { Store } from '../../src/infrastructure/json-store/store.ts';
import { type Fetcher, retryPolicy } from '../../server/pricing/sources.ts';
import { TCGCSV_JAPANESE, TcgCsv } from '../../server/pricing/tcgcsv.ts';
import { PriceUpdater } from '../../server/pricing/updater.ts';

retryPolicy.baseMs = 1;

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

function net(o: { down?: boolean } = {}) {
  const urls: string[] = [];
  const fetcher: Fetcher = async (input) => {
    const url = String(input);
    urls.push(url);
    const m = /tcgplayer\/(\d+)\/(groups|\d+\/(?:products|prices))$/.exec(url);
    if (m) {
      if (o.down) return new Response('', { status: 503 });
      const results = CATALOG[m[1]]?.[m[2]];
      return results ? Response.json({ success: true, results }) : new Response('not found', { status: 404 });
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
  const updater = (n: ReturnType<typeof net>) =>
    new PriceUpdater({
      store, assets, fetcher: n.fetcher, now: () => new Date('2026-10-03T15:00:00Z'), delayMs: 0, timeZone: 'America/Vancouver',
      tcgcsv: new TcgCsv({ fetcher: n.fetcher, gapMs: 0 }),
      tcgcsvJapanese: new TcgCsv({ fetcher: n.fetcher, gapMs: 0, category: TCGCSV_JAPANESE }),
    });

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
});
