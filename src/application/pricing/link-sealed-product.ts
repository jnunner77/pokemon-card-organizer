import type { CardId } from '#domain/cards/card.ts';
import { isSealed } from '#domain/cards/sealed.ts';
import { cardLabel } from '#domain/catalog/details.ts';
import type { InvalidDocument } from '#domain/ledger/check-document.ts';
import type { Fields } from '#domain/ledger/document.ts';
import { documentId } from '#domain/ledger/ids.ts';
import { sameSealedProduct, sealedPair, type SealedProduct } from '#domain/pricing/choice.ts';
import { priceLinkOf, relinked } from '#domain/pricing/links.ts';
import type { LedgerEvent } from '#domain/ledger/events.ts';
import { err, ok, type Result } from '#shared/result.ts';
import { readCard } from '../catalog/cards.ts';
import { commit } from '../ledger/commit.ts';
import type { PriceLinkDeps } from './deps.ts';
import { fromPriceSource, type PriceSourceFailure } from './errors.ts';
import type { CardOutcome } from './ports.ts';

export type LinkSealedProductError = InvalidDocument | { readonly code: 'CARD_NOT_FOUND' } | { readonly code: 'SOLD_OR_TRADED' } | { readonly code: 'PRICES_OFF' } | PriceSourceFailure;

export interface LinkedSealed {
  readonly outcome: CardOutcome;
  /** How many items got the product. */
  readonly items: number;
  readonly card: Fields;
}

const sold = (f: Fields) => f['status'] === 'sold' || f['status'] === 'traded';

/**
 * The person chose a sealed item's PriceCharting product (null: stopped using it): every held
 * sealed item with the same TCGplayer product gets it, sold and traded ones are left alone, and the
 * item is priced straight away. TCGplayer's product is never changed.
 */
export class LinkSealedProduct {
  readonly #deps: PriceLinkDeps;

  constructor(deps: PriceLinkDeps) {
    this.#deps = deps;
  }

  async execute({ cardId, product }: { readonly cardId: string; readonly product: SealedProduct | null }): Promise<Result<LinkedSealed, LinkSealedProductError>> {
    const id = documentId<CardId>(cardId);
    if (!id.ok) return err({ code: 'CARD_NOT_FOUND' });
    const at = this.#deps.clock.now();
    const pair = sealedPair(product, at.toISOString());
    const saved = await commit<{ items: number; line: string }, LinkSealedProductError>(this.#deps, async () => {
      const card = await this.#deps.cards.findById(id.value);
      if (!card || !isSealed(card.fields)) return err({ code: 'CARD_NOT_FOUND' });
      if (sold(card.fields)) return err({ code: 'SOLD_OR_TRADED' });
      if (!this.#deps.prices) return err({ code: 'PRICES_OFF' });
      const wanted = card.fields;
      const targets = (await this.#deps.cards.all()).filter((c) => c.id === card.id || (isSealed(c.fields) && !sold(c.fields) && sameSealedProduct(c.fields, wanted)));
      const events: LedgerEvent[] = [];
      for (const c of targets) {
        const merged = c.merge({ pricing: relinked(priceLinkOf(c.fields), { pair }, false) }, at);
        if (!merged.ok) return merged;
        await this.#deps.cards.save(c);
        events.push(...c.pullEvents());
      }
      const count = `${targets.length} sealed item${targets.length === 1 ? '' : 's'}`;
      const line = product ? `${cardLabel(wanted)}: PriceCharting product ${product.title || product.id} chosen for ${count}` : `${cardLabel(wanted)}: PriceCharting product removed from ${count}`;
      return ok({ value: { items: targets.length, line }, events });
    });
    if (!saved.ok) return saved;
    this.#deps.log.info(saved.value.line);
    const { prices } = this.#deps;
    if (!prices) return err({ code: 'PRICES_OFF' });
    const outcome = await fromPriceSource(() => prices.updateCard(cardId));
    if (!outcome.ok) return outcome;
    return ok({ outcome: outcome.value, items: saved.value.items, card: { id: cardId, ...(await readCard(this.#deps, cardId)) } });
  }
}
