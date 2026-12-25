import { type BinderHoldsCards, mayDeleteAlone } from '#domain/ledger/delete-binder.ts';
import { ok, type Result } from '#shared/result.ts';
import { commit } from './commit.ts';
import type { LedgerDeps } from './deps.ts';
import { address, type AddressError } from './documents.ts';

export interface DeleteDocumentInput {
  readonly collection: string;
  readonly id: string;
}

/** A binder holding cards is refused: it goes with its cards (DeleteBinder) or once they're out. */
export type DeleteDocumentError = AddressError | BinderHoldsCards;

/** Delete a binder, card or setting; one already gone is fine. A binder that still holds cards is refused. */
export class DeleteDocument {
  readonly #deps: LedgerDeps;

  constructor(deps: LedgerDeps) {
    this.#deps = deps;
  }

  async execute(input: DeleteDocumentInput): Promise<Result<void, DeleteDocumentError>> {
    const at = address(this.#deps, input.collection, input.id);
    if (!at.ok) return at;
    const { table } = at.value;
    const now = this.#deps.clock.now();
    return commit<void, DeleteDocumentError>(this.#deps, async () => {
      const found = await table.find();
      if (!found) return ok({ value: undefined, events: [] });
      if (at.value.collection === 'binders') {
        const alone = mayDeleteAlone(input.id, await this.#deps.cards.all());
        if (!alone.ok) return alone;
      }
      found.doc.delete(now);
      await found.delete();
      return ok({ value: undefined, events: found.doc.pullEvents() });
    });
  }
}
