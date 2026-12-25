// TCGplayer's own catalog, from tcgcsv.com: a free public copy of TCGplayer's catalog API (sets,
// products and prices as JSON, no key), refreshed every day around 20:00 UTC. It's the fallback
// for what the card databases (catalog.ts) don't have: a card TCGdex has no TCGplayer price for
// (Lost Origin's Trainer Gallery Snorlax), a card TCGdex doesn't know at all, its picture, and its
// blank rarity and release date. Pokémon is category 3 and Pokémon Japan category 85 (a TcgCsv
// asks one of them, so a Japanese card is only ever looked for among Japanese products, and an
// English one among English); each set is a "group" with its products (cards and sealed products)
// and their prices by printing ("Normal", "Holofoil", "Reverse Holofoil"…). The binder downloads
// the list of sets and only the sets its cards need, each at most once a day, a quarter second
// apart, and stops asking for the rest of an update after failing three times in a row.

import type { TcgGroup, TcgPrice } from '#domain/catalog/tcgplayer.ts';
import { candidateGroups, chooseProduct, MAX_SETS_TO_SEARCH, type TcgplayerCard, type TcgplayerQuote, tcgplayerQuote } from '#domain/pricing/tcgplayer-products.ts';
import { TcgCsvClient } from '#infrastructure/catalog/tcgcsv.ts';

export { candidateGroups, chooseProduct, tcgPrice, type TcgplayerCard as TcgCsvCard, type TcgplayerQuote as TcgCsvQuote, variantFits } from '#domain/pricing/tcgplayer-products.ts';

// Downloading from tcgcsv.com is the layers' (src/infrastructure/catalog/tcgcsv.ts), and reading
// its sets and products the domain's (src/domain/catalog/tcgplayer.ts).
export { ownNumber, productName, setName, type TcgGroup, type TcgPrice, type TcgProduct } from '#domain/catalog/tcgplayer.ts';
export type { TcgCsvOptions } from '#infrastructure/catalog/tcgcsv.ts';
export { TCGCSV_JAPANESE } from '#infrastructure/catalog/tcgcsv.ts';

/** Asks tcgcsv.com about cards (downloading each set at most once a day), for the price update. */
export class TcgCsv extends TcgCsvClient {
  /**
   * The card in TCGplayer's catalog: its product (`productId` when the card databases or the person
   * named it), found in the card's set by number, name and variant; null when it isn't certain.
   */
  async quote(card: TcgplayerCard, productId?: string | null): Promise<TcgplayerQuote | null> {
    const tiers = candidateGroups(await this.groupList(), card);
    for (const tier of tiers) {
      // Too many sets to look through means the card's set name says too little.
      if (tier.length > MAX_SETS_TO_SEARCH) continue;
      const found: { g: TcgGroup; p: NonNullable<ReturnType<typeof chooseProduct>>; prices: readonly TcgPrice[] }[] = [];
      for (const g of tier) {
        const s = await this.group(g.groupId);
        const p = chooseProduct(s.products, card, productId);
        if (p) found.push({ g, p, prices: s.prices });
      }
      if (found.length > 1) return null;
      if (found.length === 1) return tcgplayerQuote(found[0].g, found[0].p, found[0].prices, card);
    }
    return null;
  }
}
