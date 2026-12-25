import type { TcgGroup, TcgGroupContents, TcgPrice, TcgProduct } from '#domain/catalog/tcgplayer.ts';
import { candidateGroups, chooseProduct, MAX_SETS_TO_SEARCH, type TcgplayerCard, type TcgplayerQuote, tcgplayerQuote } from '#domain/pricing/tcgplayer-products.ts';
import type { TcgplayerCatalog } from '../catalog/ports.ts';
import type { TcgplayerPrices } from './ports.ts';

/** TCGplayer's catalog asked about cards, for their prices. */
export class TcgplayerProducts implements TcgplayerPrices {
  readonly #catalog: TcgplayerCatalog;

  constructor(catalog: TcgplayerCatalog) {
    this.#catalog = catalog;
  }

  reset(): void {
    this.#catalog.reset();
  }

  group(groupId: number): Promise<TcgGroupContents> {
    return this.#catalog.group(groupId);
  }

  /**
   * The card in TCGplayer's catalog: its product (`productId` when the card databases or the person
   * named it), found in the card's set by number, name and variant; null when it isn't certain.
   */
  async quote(card: TcgplayerCard, productId?: string | null): Promise<TcgplayerQuote | null> {
    const tiers = candidateGroups(await this.#catalog.groupList(), card);
    for (const tier of tiers) {
      if (tier.length > MAX_SETS_TO_SEARCH) continue;
      const found: { readonly g: TcgGroup; readonly p: TcgProduct; readonly prices: readonly TcgPrice[] }[] = [];
      for (const g of tier) {
        const s = await this.#catalog.group(g.groupId);
        const p = chooseProduct(s.products, card, productId);
        if (p) found.push({ g, p, prices: s.prices });
      }
      if (found.length > 1) return null;
      const [only] = found;
      if (only) return tcgplayerQuote(only.g, only.p, only.prices, card);
    }
    return null;
  }
}
