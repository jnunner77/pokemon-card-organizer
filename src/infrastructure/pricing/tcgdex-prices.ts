import type { CardDatabasePrices } from '#application/pricing/ports.ts';
import type { TcgdexCard } from '#domain/catalog/tcgdex.ts';
import { type CatalogQuote, catalogQuoteFrom } from '#domain/pricing/catalog-quote.ts';
import { type Fetcher, get, SourceError } from '../http/get.ts';

// Prices and pictures from the TCGdex card database's API (https://tcgdex.dev, free, no key), with
// nothing scraped. It is asked for itself, not through TcgdexCardDatabase, whose answers are
// remembered for an hour.

const TCGDEX = 'https://api.tcgdex.net/v2/en';

/** TCGdex isn't asked again until reset() once it kept failing. */
class Skipped extends SourceError {}

/** Asks TCGdex about cards. If it keeps failing it's left alone until reset(). */
export class TcgdexPrices implements CardDatabasePrices {
  static readonly breakerAfter = 3;
  readonly #fetcher: Fetcher;
  #streak = 0;

  constructor(o: { readonly fetcher?: Fetcher | undefined } = {}) {
    this.#fetcher = o.fetcher ?? fetch;
  }

  /** Start of a price update: ask TCGdex again. */
  reset(): void {
    this.#streak = 0;
  }

  /** Today's prices and picture for the TCGdex card `tcgdexId`, priced as the card's own variant. */
  async quote(tcgdexId: string, card: { readonly variant?: unknown; readonly rarity?: unknown }): Promise<CatalogQuote> {
    const td = await this.#json<TcgdexCard>(`${TCGDEX}/cards/${encodeURIComponent(tcgdexId)}`);
    return catalogQuoteFrom(td, tcgdexId, card);
  }

  async #json<T>(url: string): Promise<T> {
    if (this.#streak >= TcgdexPrices.breakerAfter) throw new Skipped('Skipped: TCGdex kept failing during this update.');
    try {
      // Raw JSON from TCGdex, typed at this boundary.
      const out = (await (await get(this.#fetcher, url, { headers: { Accept: 'application/json' } })).json()) as T;
      this.#streak = 0;
      return out;
    } catch (err) {
      this.#streak++;
      throw err;
    }
  }
}
