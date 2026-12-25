import { CheckStalledRun } from '#application/pricing/check-stalled-run.ts';
import { CurrentRun } from '#application/pricing/current-run.ts';
import { ExchangeRate } from '#application/pricing/exchange-rate.ts';
import { CardMatching } from '#application/pricing/match-card.ts';
import { PictureCard } from '#application/pricing/picture-card.ts';
import { PriceCard } from '#application/pricing/price-card.ts';
import { PriceSchedule } from '#application/pricing/price-schedule.ts';
import { PriceSealedItem } from '#application/pricing/price-sealed-item.ts';
import { PriceSources } from '#application/pricing/price-sources.ts';
import { RunPriceUpdate } from '#application/pricing/run-price-update.ts';
import type { PriceUpdateDeps } from '#application/pricing/update-deps.ts';
import type { LedgerEvent } from '#domain/ledger/events.ts';
import type { PcProduct } from '#domain/pricing/pricecharting.ts';
import { Logger } from '#infrastructure/logging/logger.ts';
import { MemoryAdminSettings } from '#infrastructure/memory/admin.ts';
import { InstantScheduler } from '#infrastructure/memory/catalog.ts';
import { MemoryLedger } from '#infrastructure/memory/ledger.ts';
import { MemoryLedgerPhotos } from '#infrastructure/memory/photos.ts';
import { MemoryCardPictures, MemoryDatabasePrices, MemoryExchangeRates, MemoryLedgerNow, MemoryPriceChartingPrices, MemoryPriceRuns, MemoryTcgplayerPrices } from '#infrastructure/memory/pricing.ts';
import { PagePriceBlend } from '#infrastructure/pricing/page-price-blend.ts';

export const product = (id: string, over: Partial<PcProduct> = {}): PcProduct => ({
  source: 'pricecharting',
  id,
  url: `https://www.pricecharting.com/game/${id}`,
  title: 'Lapras',
  set: 'Pokemon 30th Celebration',
  number: '131/128',
  usd: 10,
  thumb: null,
  released: null,
  grades: {},
  ...over,
});

export const card = (over: Record<string, unknown> = {}) => ({ name: 'Lapras', set: '30th Celebration', number: '131/128', status: 'binder', prices: [], pricing: { source: 'pricecharting', id: '100' }, ...over });

/** The price update over the in-memory adapters, with a clock the test moves. */
export function setUp(over: Partial<PriceUpdateDeps> = {}) {
  const clock = { at: Date.parse('2026-10-03T16:00:00Z') }; // 9:00 in Vancouver
  const ledger = new MemoryLedger();
  const published: LedgerEvent[] = [];
  const runs = new MemoryPriceRuns();
  const pc = new MemoryPriceChartingPrices();
  pc.products.set('100', product('100'));
  const pictures = new MemoryCardPictures();
  const scheduler = new InstantScheduler();
  const rates = new MemoryExchangeRates();
  const catalog = new MemoryDatabasePrices();
  const tcgcsv = new MemoryTcgplayerPrices();
  const config = new MemoryAdminSettings();
  const photos = new MemoryLedgerPhotos();
  const log = new Logger({ stdout: false, now: () => new Date(clock.at) });
  let ids = 0;
  const current = new CurrentRun();
  const deps: PriceUpdateDeps = {
    cards: ledger.cards,
    settings: ledger.settings,
    unitOfWork: ledger.unitOfWork,
    events: { publish: async (events) => void published.push(...events) },
    runs,
    ledger: new MemoryLedgerNow(ledger),
    ledgerPhotos: photos,
    pictures,
    scheduler,
    clock: { now: () => new Date(clock.at) },
    ids: { next: () => `entry${++ids}` },
    log,
    config,
    pricecharting: pc,
    catalog,
    tcgcsv,
    tcgcsvJapanese: null,
    rates,
    blend: new PagePriceBlend(),
    details: null,
    timeZone: 'America/Vancouver',
    hour: 5,
    keepDays: 30,
    delayMs: 1000,
    stallMs: 10 * 60_000,
    breakerAfter: 5,
    afterPrices: null,
    current,
    ...over,
  };
  const sources = new PriceSources(deps);
  const schedule = new PriceSchedule(deps);
  const exchange = new ExchangeRate(deps);
  const matching = new CardMatching(deps, sources);
  const pictureCard = new PictureCard(deps, sources);
  const sealed = new PriceSealedItem(deps, sources, schedule, pictureCard);
  const priceCard = new PriceCard(deps, sources, schedule, matching, pictureCard, sealed);
  const checkStalled = new CheckStalledRun(deps);
  const run = new RunPriceUpdate(deps, { sources, schedule, exchange, priceCard, pictures: pictureCard, checkStalled });
  return { deps, clock, ledger, published, runs, pc, pictures, scheduler, rates, catalog, tcgcsv, config, photos, log, current, sources, schedule, priceCard, checkStalled, run };
}

export type SetUp = ReturnType<typeof setUp>;

/** Lets the work in progress get as far as it can. */
export const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Makes PriceCharting hold its answers (but not the price guide) until released. */
export function holding(t: SetUp) {
  const waiting: (() => void)[] = [];
  let hold = true;
  t.pc.onAsk = () => {
    if (!hold || t.pc.asked.at(-1) === 'guide') return;
    return new Promise<void>((resolve) => waiting.push(resolve));
  };
  return {
    waiting: () => waiting.length,
    release: () => {
      hold = false;
      for (const resolve of waiting.splice(0)) resolve();
    },
  };
}

export async function until(ok: () => boolean) {
  for (let i = 0; i < 100 && !ok(); i++) await settle();
}
