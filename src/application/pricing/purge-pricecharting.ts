import type { CardId } from '#domain/cards/card.ts';
import type { InvalidDocument } from '#domain/ledger/check-document.ts';
import type { LedgerEvent } from '#domain/ledger/events.ts';
import { documentId } from '#domain/ledger/ids.ts';
import { isPricedCard } from '#domain/pricing/priced-card.ts';
import { withoutPriceCharting } from '#domain/pricing/purge.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { PriceChartingAccount, TokenVault } from '../admin/ports.ts';
import { messageOf } from '../catalog/errors.ts';
import { commit } from '../ledger/commit.ts';
import { PriceSchedule } from './price-schedule.ts';
import type { NotSavedError, RunningError } from './rebuild-past-prices.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

export type PurgeError = RunningError | NotSavedError;

export interface PurgeSummary {
  readonly cards: number;
  readonly prices: number;
  readonly removed: number;
  readonly pictures: number;
}

export type PurgeDeps = PriceUpdateDeps & {
  readonly priceChartingToken: Pick<TokenVault, 'clear'>;
  readonly priceChartingAccount: Pick<PriceChartingAccount, 'forget'>;
};

/**
 * The owner's PriceCharting subscription ended: everything that came from PriceCharting is
 * removed, as its terms ask. Its products are unlinked, its prices are taken out of the daily
 * entries, its pictures are deleted (the next update downloads others) and the token is forgotten.
 */
export class PurgePriceCharting {
  readonly #deps: PurgeDeps;
  readonly #schedule: PriceSchedule;

  constructor(deps: PurgeDeps) {
    this.#deps = deps;
    this.#schedule = new PriceSchedule(deps);
  }

  async execute({ actor }: { readonly actor?: string } = {}): Promise<Result<PurgeSummary, PurgeError>> {
    const deps = this.#deps;
    if (deps.current.running) return err({ code: 'UPDATE_RUNNING' });
    try {
      deps.priceChartingToken.clear();
      deps.priceChartingAccount.forget();
      const method = this.#schedule.priceMethod();
      const at = deps.clock.now();
      const saved = await commit<{ summary: PurgeSummary; pictures: string[] }, InvalidDocument>(deps, async () => {
        const summary = { cards: 0, prices: 0, removed: 0, pictures: 0 };
        const pictures: string[] = [];
        const events: LedgerEvent[] = [];
        for (const { id, fields } of await deps.cards.all().then((all) => all.map((c) => ({ id: String(c.id), fields: c.fields })))) {
          const purged = isPricedCard(fields) ? withoutPriceCharting(fields, deps.blend, method) : null;
          const cardId = documentId<CardId>(id);
          const card = purged && cardId.ok ? await deps.cards.findById(cardId.value) : undefined;
          if (!purged || !card) continue;
          const merged = card.merge(purged.patch, at);
          if (!merged.ok) return merged;
          await deps.cards.save(card);
          events.push(...card.pullEvents());
          summary.cards++;
          summary.prices += purged.prices;
          summary.removed += purged.removed;
          if (purged.picture) {
            pictures.push(purged.picture);
            summary.pictures++;
          }
        }
        return ok({ value: { summary, pictures }, events });
      });
      if (!saved.ok) return err({ code: 'NOT_SAVED', message: saved.error.message });
      const { summary, pictures } = saved.value;
      const used = await deps.ledgerPhotos.referenced();
      for (const picture of pictures) if (!used.has(picture)) deps.pictures.discard(picture);
      this.#schedule.noteToken();
      deps.log.info('pricing', `PriceCharting's data purged: ${summary.cards} cards, ${summary.prices} daily prices (${summary.removed} removed), ${summary.pictures} pictures`, { ...summary });
      if (actor !== undefined) deps.log.info('admin', `${actor} purged PriceCharting's data and removed its token`, { ...summary });
      return ok(summary);
    } catch (error) {
      return err({ code: 'NOT_SAVED', message: messageOf(error) });
    }
  }
}
