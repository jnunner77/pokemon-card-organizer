import { DEFAULT_PRICE_ROUNDING, type PriceRounding } from '#domain/admin/price-rounding.ts';
import type { AdminDeps } from './deps.ts';

/** How the round buttons on Price for guests round: to which step, up or down. Anyone signed in may read it. */
export class ReadPriceRounding {
  readonly #deps: Pick<AdminDeps, 'settings'>;

  constructor(deps: Pick<AdminDeps, 'settings'>) {
    this.#deps = deps;
  }

  execute(): PriceRounding {
    return this.#deps.settings.get().priceRounding ?? DEFAULT_PRICE_ROUNDING;
  }
}
