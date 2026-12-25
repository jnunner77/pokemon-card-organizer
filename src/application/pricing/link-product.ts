import type { CardId } from '#domain/cards/card.ts';
import type { InvalidDocument } from '#domain/ledger/check-document.ts';
import type { Fields } from '#domain/ledger/document.ts';
import { cardLabel } from '#domain/catalog/details.ts';
import { documentId } from '#domain/ledger/ids.ts';
import { linkChange, type LinkError, type ProductChoice } from '#domain/pricing/choice.ts';
import { SITE_NAME } from '#domain/pricing/products.ts';
import { err, ok, type Result } from '#shared/result.ts';
import { readCard } from '../catalog/cards.ts';
import { commit } from '../ledger/commit.ts';
import type { PriceLinkDeps } from './deps.ts';
import { fromPriceSource, type PriceSourceFailure } from './errors.ts';
import type { CardOutcome } from './ports.ts';

export type LinkProductError = LinkError | InvalidDocument | { readonly code: 'CARD_NOT_FOUND' } | { readonly code: 'PRICES_OFF' } | PriceSourceFailure;

export interface LinkedCard {
  readonly outcome: CardOutcome;
  readonly card: Fields;
}

/** The person chose a product (or turned pricing or a site off or on, or a preference): the card is changed and priced again. */
export class LinkProduct {
  readonly #deps: PriceLinkDeps;

  constructor(deps: PriceLinkDeps) {
    this.#deps = deps;
  }

  async execute({ cardId, choice }: { readonly cardId: string; readonly choice: ProductChoice }): Promise<Result<LinkedCard, LinkProductError>> {
    const id = documentId<CardId>(cardId);
    if (!id.ok) return err({ code: 'CARD_NOT_FOUND' });
    // Taken once: the unit of work runs again if the ledger changed meanwhile.
    const at = this.#deps.clock.now();
    const saved = await commit<{ priceNow: boolean; line: string | null }, LinkProductError>(this.#deps, async () => {
      const card = await this.#deps.cards.findById(id.value);
      if (!card) return err({ code: 'CARD_NOT_FOUND' });
      const change = linkChange(card.fields, choice, at.toISOString());
      if (!change.ok) return change;
      if (!this.#deps.prices) return err({ code: 'PRICES_OFF' });
      const { patch, priceNow, variant } = change.value;
      const was = String(card.fields['variant'] ?? '').trim() ? ` (was ${String(card.fields['variant'])})` : '';
      const line = variant && 'id' in choice ? `${cardLabel(card.fields)}: variant ${variant}${was} from ${SITE_NAME[choice.source]}` : null;
      const merged = card.merge(patch, at);
      if (!merged.ok) return merged;
      await this.#deps.cards.save(card);
      return ok({ value: { priceNow, line }, events: card.pullEvents() });
    });
    if (!saved.ok) return saved;
    if (saved.value.line) this.#deps.log.info(saved.value.line);
    const { prices } = this.#deps;
    if (!prices) return err({ code: 'PRICES_OFF' });
    const outcome = saved.value.priceNow ? await fromPriceSource(() => prices.updateCard(cardId)) : ok<CardOutcome>('off');
    if (!outcome.ok) return outcome;
    return ok({ outcome: outcome.value, card: { id: cardId, ...(await readCard(this.#deps, cardId)) } });
  }
}
