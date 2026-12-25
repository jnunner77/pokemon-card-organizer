import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';

// public/blend.js is a plain browser script, also run by the server; load it the way they do.
type Result = { usd: number; where: string; used: Record<string, number>; out: string[]; anchor: string; summary: string } | null;
type Blend = { price: (q: Record<string, number | null | undefined>, o?: object, prefer?: string | null) => Result; settings: (o?: object) => { method: string; weights: Record<string, number>; tolerance: number } };
const sandbox = { window: {} as { BinderBlend: Blend }, Object, Math, Number };
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../../public/blend.js'), 'utf8'), sandbox);
const B = sandbox.window.BinderBlend;

describe('the blended daily price', () => {
  it('weighs PriceCharting 50% and TCGplayer 50%', () => {
    const r = B.price({ pricecharting: 100, tcgplayer: 110 })!;
    expect(r).toMatchObject({ usd: 105, where: 'Blend', used: { pricecharting: 0.5, tcgplayer: 0.5 }, out: [], anchor: 'pricecharting' });
    expect(r.summary).toBe('blend of PriceCharting US$100.00 (50%), TCGplayer US$110.00 (50%)');
  });

  it('leaves out a source more than 25% from PriceCharting, giving its share to PriceCharting', () => {
    // The Magikarp: TCGplayer's price was Paldea Evolved's.
    const r = B.price({ pricecharting: 102.71, tcgplayer: 352.67 })!;
    expect(r).toMatchObject({ usd: 102.71, where: 'PriceCharting', used: { pricecharting: 1 }, out: ['tcgplayer'] });
    expect(r.summary).toBe('PriceCharting US$102.71 · left out (more than 25% from PriceCharting): TCGplayer US$352.67');
    // Exactly 25% away still counts; below the anchor counts the same as above it.
    expect(B.price({ pricecharting: 100, tcgplayer: 125 })!.out).toEqual([]);
    expect(B.price({ pricecharting: 1.2, tcgplayer: 1.5 })!.out).toEqual([]);
    expect(B.price({ pricecharting: 100, tcgplayer: 70 })!.out).toEqual(['tcgplayer']);
  });

  it("takes TCGplayer's price alone for a card that prefers it, whatever the method and tolerance", () => {
    const r = B.price({ pricecharting: 100, tcgplayer: 110 }, undefined, 'tcgplayer')!;
    expect(r).toMatchObject({ usd: 110, where: 'TCGplayer', used: { tcgplayer: 1 }, out: [] });
    expect(r.summary).toBe("TCGplayer US$110.00 (TCGplayer's price for this card; PriceCharting US$100.00 not used)");
    for (const method of ['blend', 'highest', 'pricecharting']) {
      expect(B.price({ pricecharting: 100, tcgplayer: 110 }, { method }, 'tcgplayer')).toMatchObject({ usd: 110, where: 'TCGplayer' });
      // Even far outside the tolerance.
      expect(B.price({ pricecharting: 102.71, tcgplayer: 352.67 }, { method }, 'tcgplayer')).toMatchObject({ usd: 352.67, where: 'TCGplayer' });
      // No TCGplayer price that day: the method's result, PriceCharting's.
      expect(B.price({ pricecharting: 100 }, { method }, 'tcgplayer')).toEqual(B.price({ pricecharting: 100 }, { method }));
    }
    expect(B.price({ tcgplayer: 50 }, undefined, 'tcgplayer')!.summary).toBe("TCGplayer US$50.00 (TCGplayer's price for this card)");
    // Nothing else changes the price.
    for (const other of [null, undefined, 'pricecharting', 'ebay']) expect(B.price({ pricecharting: 100, tcgplayer: 110 }, undefined, other)).toMatchObject({ usd: 105, where: 'Blend' });
  });

  it('uses the one source that has a price', () => {
    expect(B.price({ pricecharting: 100, tcgplayer: 120 })).toMatchObject({ usd: 110, used: { pricecharting: 0.5, tcgplayer: 0.5 } });
    expect(B.price({ tcgplayer: 100 })).toMatchObject({ usd: 100, where: 'TCGplayer', anchor: 'tcgplayer', summary: 'TCGplayer US$100.00' });
    expect(B.price({})).toBeNull();
    expect(B.price({ pricecharting: 0, tcgplayer: null })).toBeNull();
  });

  it('ignores a Cardmarket quote (it is no longer a source)', () => {
    expect(B.price({ pricecharting: 100, cardmarket: 90 })).toMatchObject({ usd: 100, where: 'PriceCharting', used: { pricecharting: 1 } });
    expect(B.price({ pricecharting: 100, tcgplayer: 110, cardmarket: 90 })!.usd).toBe(105);
    expect(B.price({ cardmarket: 90 })).toBeNull();
  });

  it('takes the highest within 25% of PriceCharting, or PriceCharting’s price', () => {
    const o = { method: 'highest' };
    expect(B.price({ pricecharting: 100, tcgplayer: 120 }, o)).toMatchObject({ usd: 120, where: 'TCGplayer', summary: 'highest of PriceCharting US$100.00, TCGplayer US$120.00' });
    const far = B.price({ pricecharting: 102.71, tcgplayer: 352.67 }, o)!;
    expect(far).toMatchObject({ usd: 102.71, where: 'PriceCharting', out: ['tcgplayer'] });
    expect(far.summary).toBe('PriceCharting US$102.71 · the highest, TCGplayer US$352.67, is more than 25% from PriceCharting');
    // PriceCharting itself the highest: it's the anchor, so it's taken.
    expect(B.price({ pricecharting: 300, tcgplayer: 100 }, o)).toMatchObject({ usd: 300, where: 'PriceCharting' });
  });

  it('PriceCharting first, and its own weights and tolerance', () => {
    expect(B.price({ pricecharting: 100, tcgplayer: 120 }, { method: 'pricecharting' })).toMatchObject({ usd: 100, where: 'PriceCharting' });
    expect(B.price({ tcgplayer: 120 }, { method: 'pricecharting' })).toMatchObject({ usd: 120, where: 'TCGplayer' });
    expect(B.price({ pricecharting: 100, tcgplayer: 140 }, { tolerance: 50, weights: { pricecharting: 50, tcgplayer: 50 } })).toMatchObject({ usd: 120, out: [] });
    expect(B.settings({ method: 'nonsense', tolerance: -3, weights: { tcgplayer: 'x' } })).toEqual({ method: 'blend', weights: { pricecharting: 50, tcgplayer: 50 }, tolerance: 25 });
    // A saved Cardmarket weight never comes through.
    expect(B.settings({ weights: { pricecharting: 40, tcgplayer: 40, cardmarket: 5 } }).weights).toEqual({ pricecharting: 40, tcgplayer: 40 });
  });
});

describe('rebuilding past daily prices', () => {
  // Loaded here so the vm-loaded blend above stays independent of the server modules.
  const setup = async () => {
    const os = await import('node:os');
    const { Store } = await import('../../src/infrastructure/json-store/store.ts');
    const { PhotoFiles: Assets } = await import('../../src/infrastructure/photos/photo-files.ts');
    const { AdminFile: Config } = await import('../../src/infrastructure/admin/admin-file.ts');
    const { PriceUpdater } = await import('./support/price-updater.ts');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-rebuild-'));
    const store = new Store(dir);
    const config = new Config(dir);
    const u = new PriceUpdater({ store, assets: new Assets(dir), config, delayMs: 0 });
    return { dir, store, config, u };
  };
  const day = (date: string, quotes: Record<string, number>, over: object = {}) => {
    const usd = Math.max(...Object.values(quotes));
    return { id: date, date, type: 'market', currency: 'CAD', auto: true, usd, amount: Math.round(usd * 140) / 100, where: 'x', quotes, note: 'Daily update · highest', ...over };
  };

  it('works each day out again with the method, at its own rate, leaving the rest alone', async () => {
    const { dir, store, config, u } = await setup();
    store.set('cards', 'a', {
      name: 'Pikachu', status: 'binder',
      prices: [
        day('2026-10-09', { pricecharting: 100, tcgplayer: 110, cardmarket: 90 }), // blend 105 without Cardmarket (was 110)
        day('2026-10-10', { pricecharting: 102.71, tcgplayer: 352.67 }), // TCGplayer left out: 102.71 (was 352.67)
        day('2026-10-08', { pricecharting: 900 }, { grade: 'PSA 10' }), // graded: as it is
        day('2026-10-07', { cardmarket: 50 }), // only Cardmarket: as it is
        { id: 'old', date: '2026-10-01', type: 'market', currency: 'CAD', auto: true, usd: 50, amount: 70, where: 'TCGplayer' }, // no quotes: as it is
        { id: 'mine', date: '2026-10-05', type: 'paid', currency: 'CAD', amount: 80 },
      ],
    });
    store.set('cards', 'sold', { name: 'Mew', status: 'sold', prices: [day('2026-10-10', { pricecharting: 10, tcgplayer: 20 })] });
    const preview = await u.rebuildPrices(false);
    expect(preview).toMatchObject({ method: 'blend', cards: 2, prices: 3, valueBefore: 493.74, valueAfter: 143.79, copy: null });
    expect(preview.biggest[0]).toEqual({ card: 'Pikachu', before: 493.74, after: 143.79 });
    // Nothing saved by a preview.
    expect((store.get('cards', 'a')!.prices as { amount: number }[])[1].amount).toBe(493.74);
    let copied = false;
    const done = await u.rebuildPrices(true, () => ((copied = true), 'db-snapshot-x.json'));
    expect(done).toMatchObject({ prices: 3, copy: 'db-snapshot-x.json' });
    expect(copied).toBe(true);
    const a = Object.fromEntries((store.get('cards', 'a')!.prices as { id: string }[]).map((e) => [e.id, e])) as unknown as Record<string, { amount: number; usd: number; where: string; note: string }>;
    expect(a['2026-10-09']).toMatchObject({ usd: 105, amount: 147, where: 'Blend' });
    expect(a['2026-10-09'].note).toBe('Daily update · blend of PriceCharting US$100.00 (50%), TCGplayer US$110.00 (50%) at 1.4000 (rebuilt: Blended)');
    expect(a['2026-10-10']).toMatchObject({ usd: 102.71, amount: 143.79, where: 'PriceCharting' });
    expect(a['2026-10-08']).toMatchObject({ amount: 1260 });
    expect(a['2026-10-07']).toMatchObject({ usd: 50, amount: 70, where: 'x', quotes: { cardmarket: 50 } });
    expect(a.old).toMatchObject({ amount: 70 });
    expect(a.mine).toMatchObject({ amount: 80 });
    // Nothing more to do the second time; switching to Highest changes them again.
    expect((await u.rebuildPrices(false)).prices).toBe(0);
    config.set({ priceMethod: { method: 'highest', weights: { pricecharting: 50, tcgplayer: 50 }, tolerance: 25 } });
    await u.rebuildPrices(true);
    const h = Object.fromEntries((store.get('cards', 'a')!.prices as { id: string }[]).map((e) => [e.id, e])) as unknown as Record<string, { usd: number; where: string }>;
    expect(h['2026-10-09']).toMatchObject({ usd: 110, where: 'TCGplayer' });
    expect(h['2026-10-10']).toMatchObject({ usd: 102.71, where: 'PriceCharting' });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('is set and run by administrators, with a copy of the ledger first', async () => {
    const request = (await import('./support/request.ts')).default;
    const { createApp } = await import('../../src/compose.ts');
    const { Logger } = await import('../../src/infrastructure/logging/logger.ts');
    const { dir, store, config, u } = await setup();
    const log = new Logger({ stdout: false });
    const app = createApp({ store, assets: (u as unknown as { assets: never }).assets, log, config, updater: u, publicDir: path.join(import.meta.dirname, '../../public') });
    store.set('cards', 'a', { name: 'Pikachu', status: 'binder', prices: [day('2026-10-09', { pricecharting: 100, tcgplayer: 110 })] });
    await request(app).put('/api/admin/pricing/method').send({ method: 'blend', weights: { pricecharting: 0, tcgplayer: 0 }, tolerance: 25 }).expect(400);
    await request(app).put('/api/admin/pricing/method').send({ method: 'blend', weights: { pricecharting: 40, tcgplayer: 40, cardmarket: 20 }, tolerance: 25 }).expect(400);
    await request(app).put('/api/admin/pricing/method').send({ method: 'pricecharting', weights: { pricecharting: 50, tcgplayer: 50 }, tolerance: 25 }).expect(200);
    expect(store.get('settings', 'pricing')).toMatchObject({ priceMethod: { method: 'pricecharting' } });
    expect((await request(app).post('/api/admin/pricing/rebuild').send({}).expect(200)).body).toMatchObject({ prices: 1, copy: null });
    const r = await request(app).post('/api/admin/pricing/rebuild').send({ apply: true }).expect(200);
    expect(r.body.copy).toMatch(/^db-snapshot-.*before-rebuilding-daily-prices\.json$/);
    expect(store.get('cards', 'a')!.prices).toEqual([expect.objectContaining({ usd: 100, amount: 140, where: 'PriceCharting' })]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('takes no copy of the ledger when applying would change nothing', async () => {
    const request = (await import('./support/request.ts')).default;
    const { createApp } = await import('../../src/compose.ts');
    const { Logger } = await import('../../src/infrastructure/logging/logger.ts');
    const { dir, store, config, u } = await setup();
    const app = createApp({ store, assets: (u as unknown as { assets: never }).assets, log: new Logger({ stdout: false }), config, updater: u, publicDir: path.join(import.meta.dirname, '../../public') });
    store.set('cards', 'a', { name: 'Pikachu', status: 'binder', prices: [day('2026-10-09', { pricecharting: 100, tcgplayer: 110 })] });
    await request(app).put('/api/admin/pricing/method').send({ method: 'pricecharting', weights: { pricecharting: 50, tcgplayer: 50 }, tolerance: 25 }).expect(200);
    expect((await request(app).post('/api/admin/pricing/rebuild').send({ apply: true }).expect(200)).body.copy).toMatch(/^db-snapshot-/);
    const again = await request(app).post('/api/admin/pricing/rebuild').send({ apply: true }).expect(200);
    expect(again.body).toMatchObject({ cards: 0, copy: null });
    expect(fs.readdirSync(path.join(dir, 'backups')).filter((f) => f.startsWith('db-snapshot-'))).toHaveLength(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
