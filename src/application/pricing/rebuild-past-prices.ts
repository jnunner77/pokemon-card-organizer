import type { CardId } from '#domain/cards/card.ts';
import type { InvalidDocument } from '#domain/ledger/check-document.ts';
import { documentId } from '#domain/ledger/ids.ts';
import { isPricedCard } from '#domain/pricing/priced-card.ts';
import { rebuiltPrices, type RebuildSummary } from '#domain/pricing/rebuild.ts';
import type { LedgerEvent } from '#domain/ledger/events.ts';
import { err, ok, type Result } from '#shared/result.ts';
import { messageOf } from '../catalog/errors.ts';
import { commit } from '../ledger/commit.ts';
import { PriceSchedule } from './price-schedule.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

export type RunningError = { readonly code: 'UPDATE_RUNNING' };
export type NotSavedError = { readonly code: 'NOT_SAVED'; readonly message: string };
export type RebuildError = RunningError | NotSavedError;

export type RebuildDeps = PriceUpdateDeps & {
  /** Keep a copy of the ledger before it's changed; its name. */
  readonly keepCopy: (actor: string) => Promise<string | null>;
};

/**
 * Work every card's past automatic daily prices out again with the current price method. With
 * `apply`, saves them after keeping a copy of the ledger; otherwise only says what would change.
 */
export class RebuildPastPrices {
  readonly #deps: RebuildDeps;
  readonly #schedule: PriceSchedule;

  constructor(deps: RebuildDeps) {
    this.#deps = deps;
    this.#schedule = new PriceSchedule(deps);
  }

  async execute({ actor, apply }: { readonly actor?: string; readonly apply: boolean }): Promise<Result<RebuildSummary, RebuildError>> {
    const deps = this.#deps;
    try {
      const done = await this.#rebuild(actor ?? 'someone', apply);
      if (done.ok && apply && actor !== undefined) deps.log.info('admin', `${actor} rebuilt the past daily prices`, { cards: done.value.cards, prices: done.value.prices });
      return done;
    } catch (error) {
      return err({ code: 'NOT_SAVED', message: messageOf(error) });
    }
  }

  async #rebuild(actor: string, apply: boolean): Promise<Result<RebuildSummary, RebuildError>> {
    const deps = this.#deps;
    if (apply && deps.current.running) return err({ code: 'UPDATE_RUNNING' });
    const method = this.#schedule.priceMethod();
    const cards = deps.ledger.cards().flatMap(({ id, card }) => (isPricedCard(card) ? [{ id, card }] : []));
    const preview = rebuiltPrices(cards, deps.blend, method).summary;
    // The copy is taken first, and only when the rebuild will save something.
    if (!apply || !preview.cards) return ok(preview);
    const copy = await deps.keepCopy(actor);
    if (deps.current.running) return err({ code: 'UPDATE_RUNNING' });
    const at = deps.clock.now();
    const saved = await commit<RebuildSummary, InvalidDocument>(deps, async () => {
      const all = await deps.cards.all();
      const { summary, patches } = rebuiltPrices(
        all.flatMap((c) => (isPricedCard(c.fields) ? [{ id: String(c.id), card: c.fields }] : [])),
        deps.blend,
        method,
      );
      const events: LedgerEvent[] = [];
      for (const { id, patch } of patches) {
        const cardId = documentId<CardId>(id);
        const card = cardId.ok ? await deps.cards.findById(cardId.value) : undefined;
        if (!card) continue;
        const merged = card.merge(patch, at);
        if (!merged.ok) return merged;
        await deps.cards.save(card);
        events.push(...card.pullEvents());
      }
      return ok({ value: { ...summary, copy: patches.length ? copy : null }, events });
    });
    if (!saved.ok) return err({ code: 'NOT_SAVED', message: saved.error.message });
    const out = saved.value;
    if (out.cards) {
      deps.log.info('pricing', `Past daily prices rebuilt (${deps.blend.names[method.method]}): ${out.prices} prices on ${out.cards} cards; collection value C$${out.valueBefore.toFixed(2)} → C$${out.valueAfter.toFixed(2)}`, { ...out, biggest: undefined });
    }
    return ok(out);
  }
}
