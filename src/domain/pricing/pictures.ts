import { tcgImage } from '../catalog/tcgplayer.ts';
import type { CatalogQuote } from './catalog-quote.ts';
import type { PricedCard } from './priced-card.ts';
import type { TcgplayerQuote } from './tcgplayer-products.ts';

// Which pictures a card's official picture can come from, and which cards a picture update visits.

type Product = { readonly source: string; readonly id: string } | null;

/**
 * The pictures to try for a card, best first. A PriceCharting or pokemontcg.io picture the card
 * already has (from before pokemontcg.io was dropped) is kept: they're as large. Otherwise the
 * main product's, then the card's TCGplayer product's (717×1000: TCGdex has no pictures of some
 * sets, Trainer Galleries among them), then TCGdex's own (600×825), which the TCGplayer product's
 * replaces once there is one.
 */
export function pictureUrls(card: PricedCard, cat: CatalogQuote | null, link: Product, pair: Product, mainImage: string | null, tcq: TcgplayerQuote | null = null): (string | null | undefined)[] {
  const current = card.officialImageId ? (card.pricing?.imageUrl ?? '') : '';
  if (/pricecharting/i.test(current)) return [];
  // A special variant (a Poké Ball pattern, say) is pictured by its own TCGplayer product, which shows it.
  if (cat?.special && link?.source === 'tcgplayer' && mainImage) return [mainImage];
  if (/pokemontcg\.io/i.test(current)) return [];
  const ownTcg = link?.source === 'tcgplayer' ? link : pair?.source === 'tcgplayer' ? pair : null;
  // The databases' product only for a plain printing (they sometimes name one product for several
  // special ones), else TCGplayer's own catalog's (which names its variant), and not when the
  // person turned TCGplayer off for the card.
  const off = card.pricing?.pair?.source === 'tcgplayer' && !!card.pricing.pair.off;
  const tcgId = ownTcg?.id ?? (off ? null : ((cat?.special ? null : cat?.tcgplayerProduct) ?? tcq?.productId ?? null));
  const tcgdexPicture = card.officialImageId ? null : (cat?.fallbackImage ?? null);
  return [mainImage, tcgId ? tcgImage(tcgId, 1000) : null, tcgdexPicture];
}

/** Whether a picture update should visit the card: it has no official picture, or TCGdex's smaller one. */
export function needsPicture(card: PricedCard, hasFile: (id: string) => boolean): boolean {
  if (card.pricing?.source === 'off' || card.status === 'sold' || card.status === 'traded') return false;
  return !card.officialImageId || !hasFile(card.officialImageId) || /tcgdex/i.test(card.pricing?.imageUrl ?? '');
}

/** The host a picture comes from, for the log. */
export const hostOf = (url: string): string => /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^/?#]*)/i.exec(url)?.[1]?.toLowerCase() ?? url;
