import type { PriceMethod } from '#domain/admin/settings.ts';
import { dayIn } from '#domain/pricing/calendar.ts';
import type { PriceUpdateSchedule } from '../admin/ports.ts';
import { safely } from '../safely.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

/** When the daily update runs, how it works the day's price out, and what it tells the pages about that. */
export class PriceSchedule {
  readonly #deps: PriceUpdateDeps;

  constructor(deps: PriceUpdateDeps) {
    this.#deps = deps;
  }

  /** Whether the daily run is on, and its hour (administrators can change both); whether PriceCharting has its token. */
  schedule(): PriceUpdateSchedule {
    const { config, hour, timeZone, pricecharting } = this.#deps;
    const c = config?.get().pricing;
    return { enabled: c?.enabled ?? true, hour: c?.hour ?? hour, timeZone, pricecharting: !!pricecharting?.ready, priceMethod: this.priceMethod() };
  }

  /** How a card's daily price is worked out (public/blend.js), as administrators set it. */
  priceMethod(): PriceMethod {
    return this.#deps.blend.settings(this.#deps.config?.get().priceMethod ?? null);
  }

  /**
   * Tell the page whether PriceCharting has its token, and how daily prices are worked out
   * (settings/pricing, which every page follows: Fix past daily prices uses the same method).
   */
  noteToken(): void {
    const runs = this.#deps.runs.load();
    if (runs.noteSettings(!!this.#deps.pricecharting?.ready, this.priceMethod())) this.#deps.runs.save(runs);
  }

  /** Today's date (YYYY-MM-DD) in the ledger's time zone. */
  today(at: Date = this.#deps.clock.now()): string {
    return dayIn(this.#deps.timeZone, at);
  }

  /** Prices changed (an update finished, or a card's Update now): the price watches are checked. */
  pricesChanged(): void {
    const { afterPrices, log } = this.#deps;
    if (afterPrices) safely(log, 'pricing', 'Checking the price watches', afterPrices);
  }
}
