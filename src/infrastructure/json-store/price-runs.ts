import type { PriceRunRepository } from '#domain/pricing/repository.ts';
import { PriceRuns } from '#domain/pricing/run.ts';
import type { Store } from './store.ts';

/**
 * The price update's state in the ledger's settings (settings/pricing), checked, saved and sent to
 * open pages as one change, at once.
 */
export class StorePriceRuns implements PriceRunRepository {
  readonly #store: Store;

  constructor(store: Store) {
    this.#store = store;
  }

  load(): PriceRuns {
    return PriceRuns.reconstitute(this.#store.get('settings', 'pricing') ?? {});
  }

  save(runs: PriceRuns): void {
    this.#store.set('settings', 'pricing', { ...runs.toSnapshot() });
  }
}
