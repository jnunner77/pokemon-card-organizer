// Where prices and card images come from, and how the binder asks.
//
// PriceCharting's official API (pricecharting.ts, with the owner's subscription token) gives each
// card's ungraded price, recent eBay sales, and its graded prices. TCGplayer's market price comes from the TCGdex card database (catalog.ts), and what it lacks from
// TCGplayer's own catalog (tcgcsv.ts); pictures from TCGplayer's products and TCGdex. A card is
// priced from all of them, blended (updater.ts). No site's pages are read; the daily run records
// failures instead of stopping.

import { type Fetcher, get, SourceError } from '#infrastructure/http/get.ts';

// The price sites' products are the domain's (src/domain/pricing/products.ts).
export { type Candidate, type PriceSite as Source, type ProductInfo, type Quote, releaseDate } from '#domain/pricing/products.ts';

// Asking a site (with retries, a timeout and an honest user agent) is the layers' own
// (src/infrastructure/http/get.ts), shared with the card databases' adapters.
export { type Fetcher, get, ProductGone, Refused, retryAfterMs, retryPolicy, retryWait, SourceError } from '#infrastructure/http/get.ts';

// ---- TCGplayer --------------------------------------------------------------------

/** A TCGplayer product's picture on TCGplayer's image server (the product ids come from TCGdex, catalog.ts). */
export { tcgImage } from '#domain/catalog/tcgplayer.ts';

// ---- Exchange rate ----------------------------------------------------------------

/**
 * The Bank of Canada's daily USD to CAD rate (published each business day around 16:30 ET).
 */
export async function exchangeRates(fetcher: Fetcher): Promise<{ rate: number; date: string }> {
  const res = await get(fetcher, 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1');
  const obs = ((await res.json()) as { observations?: { d: string; FXUSDCAD?: { v: string } }[] }).observations?.[0];
  const rate = Number(obs?.FXUSDCAD?.v);
  if (!obs || !(rate > 0.5 && rate < 5)) throw new SourceError('The Bank of Canada rate was missing or out of range');
  return { rate, date: obs.d };
}
