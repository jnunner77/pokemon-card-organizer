import type { BinderId } from '#domain/binders/binder.ts';
import { type BinderChanged, deleteBinder } from '#domain/ledger/delete-binder.ts';
import { documentId, type InvalidId } from '#domain/ledger/ids.ts';
import { err, ok, type Result } from '#shared/result.ts';
import { commit } from './commit.ts';
import type { LedgerDeps } from './deps.ts';

export interface DeleteBinderInput {
  /** Who is deleting it, for the activity log. */
  readonly actor: string;
  readonly binderId: string;
  /** How many cards the page showed in the binder; if it holds another number now, nothing is deleted. */
  readonly expectedCards: number;
}

export interface DeleteBinderOutput {
  /** The ids of the cards deleted with the binder. */
  readonly deleted: readonly string[];
}

export type DeleteBinderError = InvalidId | BinderChanged;

/** Delete a binder or display case with every card in it, all at once; one already gone is fine. */
export class DeleteBinder {
  readonly #deps: LedgerDeps;

  constructor(deps: LedgerDeps) {
    this.#deps = deps;
  }

  async execute(input: DeleteBinderInput): Promise<Result<DeleteBinderOutput, DeleteBinderError>> {
    const id = documentId<BinderId>(input.binderId);
    if (!id.ok) return err(id.error);
    const now = this.#deps.clock.now();
    const done = await commit<{ readonly deleted: readonly string[]; readonly name: string | null; readonly existed: boolean }, DeleteBinderError>(this.#deps, async () => {
      const binder = await this.#deps.binders.findById(id.value);
      if (!binder) return ok({ value: { deleted: [], name: null, existed: false }, events: [] });
      const name = binder.name;
      const removed = deleteBinder(binder, await this.#deps.cards.all(), input.expectedCards, now);
      if (!removed.ok) return removed;
      for (const card of removed.value) await this.#deps.cards.delete(card);
      await this.#deps.binders.delete(binder);
      const events = [...removed.value.flatMap((c) => c.pullEvents()), ...binder.pullEvents()];
      return ok({ value: { deleted: removed.value.map((c) => String(c.id)), name, existed: true }, events });
    });
    if (!done.ok) return done;
    const { deleted, name, existed } = done.value;
    if (existed) {
      const n = deleted.length;
      this.#deps.activity.info(`${input.actor} deleted ${name ?? 'a binder'}${n === 0 ? '' : ` and its ${n} card${n === 1 ? '' : 's'}`}`);
    }
    return ok({ deleted });
  }
}
