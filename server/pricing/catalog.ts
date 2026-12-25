// Prices and pictures from the TCGdex card database's API, with nothing scraped:
//
// - TCGdex (https://tcgdex.dev, free, no key), which the binder already matches every card to for
//   its details (src/application/catalog). Each card lists its variants (regular, reverse, holo, patterns such
//   as Poké Ball and Master Ball, stamps, 1st Edition, Shadowless), each with its own TCGplayer
//   product and price, refreshed daily. A card is priced from the
//   variant its Variant field names, never from another variant's price. Its TCGplayer product's
//   picture (717×1000), then TCGdex's own (600×825), picture the card.
//
// TCGplayer's own catalog (tcgcsv.ts) fills what TCGdex lacks. The updater (updater.ts) blends
// these with PriceCharting's price.

import { type CatalogQuote, catalogQuoteFrom } from '#domain/pricing/catalog-quote.ts';
import type { TcgdexCard } from '#domain/catalog/tcgdex.ts';
import { type Fetcher, SourceError, get } from './sources.ts';

// Reading a TCGdex card's printings and their prices is the domain's (src/domain/catalog/printings.ts).
export { chooseVariant, featuresOf, namesFeature, pickPrinting, type Printing, printingOf, tcgdexTcgplayer, variantLabel, variantPrices } from '#domain/catalog/printings.ts';
export type { TcgdexCard, TcgdexVariant } from '#domain/catalog/tcgdex.ts';

const TCGDEX = 'https://api.tcgdex.net/v2/en';

// ---- one card -----------------------------------------------------------------------

// What TCGdex says about one card today is the domain's (src/domain/pricing/catalog-quote.ts).
export type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';

export interface CatalogOptions {
  fetcher?: Fetcher;
}

/** TCGdex isn't asked again until reset() once it kept failing. */
class Skipped extends SourceError {}

/** Asks TCGdex about cards. If it keeps failing it's left alone until reset(). */
export class Catalog {
  private readonly fetcher: Fetcher;
  private streak = 0;
  static readonly breakerAfter = 3;

  constructor(o: CatalogOptions = {}) {
    this.fetcher = o.fetcher ?? fetch;
  }

  /** Start of a price update: ask TCGdex again. */
  reset() {
    this.streak = 0;
  }

  private async json<T>(url: string): Promise<T> {
    if (this.streak >= Catalog.breakerAfter) throw new Skipped('Skipped: TCGdex kept failing during this update.');
    try {
      const out = (await (await get(this.fetcher, url, { headers: { Accept: 'application/json' } })).json()) as T;
      this.streak = 0;
      return out;
    } catch (err) {
      this.streak++;
      throw err;
    }
  }

  /** Today's prices and picture for the TCGdex card `tcgdexId`, priced as the card's own variant. */
  async quote(tcgdexId: string, card: { variant?: unknown; rarity?: unknown }): Promise<CatalogQuote> {
    const td = await this.json<TcgdexCard>(`${TCGDEX}/cards/${encodeURIComponent(tcgdexId)}`);
    return catalogQuoteFrom(td, tcgdexId, card);
  }
}
