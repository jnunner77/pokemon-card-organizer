import { isSealed } from '#domain/cards/sealed.ts';
import type { Fields } from '#domain/ledger/document.ts';
import { catalogProduct } from '#domain/pricing/links.ts';
import { chooseMatch, searchQuery } from '#domain/pricing/matching.ts';
import { sealedCandidates } from '#domain/pricing/pricecharting.ts';
import type { Candidate } from '#domain/pricing/products.ts';
import { err, ok, type Result } from '#shared/result.ts';
import { readCard } from '../catalog/cards.ts';
import type { PriceLinkDeps } from './deps.ts';
import { fromPriceSource, type PriceSourceFailure } from './errors.ts';
import type { CardPrices } from './ports.ts';

/**
 * Products the person can choose from for a card: PriceCharting's search, and the TCGplayer product
 * the card database names. A sealed item's are PriceCharting's products without a card number,
 * boxes first, with no card database asked.
 */
export function findProducts(prices: CardPrices, card: Fields, query: string | undefined): Promise<Result<readonly Candidate[], PriceSourceFailure>> {
  return fromPriceSource(async () => {
    if (isSealed(card)) return sealedCandidates(await prices.searchPriceCharting(query?.trim() || String(card['name'] ?? '')));
    const q = query?.trim() || searchQuery(card);
    // PriceCharting failing here only leaves its products out: the card database's may still be there.
    const [pc, cat] = await Promise.all([prices.searchPriceCharting(q).catch((): readonly Candidate[] => []), prices.databaseQuote(card)]);
    const ranked = chooseMatch(card, pc, cat?.everyCopyStamps)
      .candidates.concat(pc)
      .filter((c, i, a) => a.findIndex((x) => x.id === c.id) === i);
    const known = catalogProduct(cat);
    return [...ranked.slice(0, 12), ...(known ? [known] : [])];
  });
}

export type SearchProductsError = { readonly code: 'CARD_NOT_FOUND' } | { readonly code: 'PRICES_OFF' } | PriceSourceFailure;

export class SearchProducts {
  readonly #deps: PriceLinkDeps;

  constructor(deps: PriceLinkDeps) {
    this.#deps = deps;
  }

  async execute({ cardId, query }: { readonly cardId: string; readonly query?: string | undefined }): Promise<Result<{ readonly candidates: readonly Candidate[] }, SearchProductsError>> {
    const card = await readCard(this.#deps, cardId);
    if (!card) return err({ code: 'CARD_NOT_FOUND' });
    if (!this.#deps.prices) return err({ code: 'PRICES_OFF' });
    const found = await findProducts(this.#deps.prices, card, query);
    return found.ok ? ok({ candidates: found.value }) : found;
  }
}
