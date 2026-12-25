import type { Fields } from '#domain/ledger/document.ts';
import { err, ok, type Result } from '#shared/result.ts';
import { readCard } from '../catalog/cards.ts';
import type { PriceLinkDeps } from './deps.ts';
import { fromPriceSource, type PriceSourceFailure } from './errors.ts';
import type { CardOutcome } from './ports.ts';

export type RefreshPriceError = { readonly code: 'CARD_NOT_FOUND' } | { readonly code: 'PRICES_OFF' } | PriceSourceFailure;

/** Update now: price one card straight away, and check its new price against its watches. */
export class RefreshPrice {
  readonly #deps: PriceLinkDeps;

  constructor(deps: PriceLinkDeps) {
    this.#deps = deps;
  }

  async execute({ cardId }: { readonly cardId: string }): Promise<Result<{ readonly outcome: CardOutcome; readonly card: Fields }, RefreshPriceError>> {
    if (!(await readCard(this.#deps, cardId))) return err({ code: 'CARD_NOT_FOUND' });
    const { prices } = this.#deps;
    if (!prices) return err({ code: 'PRICES_OFF' });
    const outcome = await fromPriceSource(() => prices.updateCard(cardId));
    if (!outcome.ok) return outcome;
    if (outcome.value === 'updated') prices.pricesChanged();
    return ok({ outcome: outcome.value, card: { id: cardId, ...(await readCard(this.#deps, cardId)) } });
  }
}
