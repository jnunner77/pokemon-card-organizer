import type { LedgerNow } from '#application/pricing/ports.ts';
import type { Fields } from '#domain/ledger/document.ts';
import type { Store } from './store.ts';

/** The ledger as the store has it right now. */
export class StoreLedgerNow implements LedgerNow {
  readonly #store: Store;

  constructor(store: Store) {
    this.#store = store;
  }

  card(id: string): Fields | undefined {
    return this.#store.get('cards', id);
  }

  cards(): readonly { readonly id: string; readonly card: Fields }[] {
    return this.#store.entries('cards').map(([id, card]) => ({ id, card }));
  }

  main(): Fields {
    return this.#store.get('settings', 'main') ?? {};
  }
}
