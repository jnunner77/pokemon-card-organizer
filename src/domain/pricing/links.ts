import { PRICING_SOURCES } from '../cards/card-fields.ts';
import { withoutStamps } from '../catalog/printings.ts';
import { tcgImage } from '../catalog/tcgplayer.ts';
import type { Fields } from '../ledger/document.ts';
import type { CatalogQuote } from './catalog-quote.ts';
import { type CardForMatch, type MatchResult, otherBall, otherPrinting } from './matching.ts';
import type { PricePreference } from './price-method.ts';
import { type Candidate, PRICE_SITES, type PriceSite } from './products.ts';
import type { TcgplayerQuote } from './tcgplayer-products.ts';

// Which product on the price sites a card is linked to: the card's `pricing` (its main product)
// and its `pair` (the same card's product on the other site).

/** A card's `pricing`: which product on a price site it is. */
export interface PriceLink {
  readonly source: PriceSite | 'none' | 'off';
  readonly id?: string | null | undefined;
  readonly url?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly set?: string | null | undefined;
  readonly linkedBy?: 'auto' | 'user' | null | undefined;
  readonly linkedAt?: string | null | undefined;
  readonly imageUrl?: string | null | undefined;
  readonly checkedAt?: string | null | undefined;
  readonly error?: string | null | undefined;
  /** A sealed item's TCGplayer set (tcgcsv group), whose prices hold its product's. */
  readonly groupId?: number | null | undefined;
  readonly candidates?: readonly Candidate[] | null | undefined;
  /** The card's product on the other site; the higher of the two sites' prices is logged. */
  readonly pair?: PricePair | null | undefined;
  /** The person chose TCGplayer's price alone for this card (when it has one that day; else the ledger's method). */
  readonly prefer?: PricePreference | null | undefined;
  /** The card's TCGdex id as last priced. */
  readonly catalog?: { readonly tcgdexId?: string | null | undefined } | null | undefined;
}

/**
 * The card's product on the other price site. No `id`: that site was searched (at checkedAt)
 * without a certain match. `off`: the person said not to use that site for this card.
 */
export interface PricePair {
  readonly source: PriceSite;
  readonly id?: string | null | undefined;
  readonly url?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly set?: string | null | undefined;
  readonly linkedBy?: 'auto' | 'user' | null | undefined;
  readonly linkedAt?: string | null | undefined;
  readonly off?: boolean | null | undefined;
  readonly checkedAt?: string | null | undefined;
  readonly error?: string | null | undefined;
  /** PriceCharting was looked for without the stamp every copy of the card has (chooseMatch). */
  readonly stampRead?: boolean | null | undefined;
}

const isPriceLink = (v: unknown): v is PriceLink => typeof v === 'object' && v !== null && 'source' in v && (PRICING_SOURCES as readonly unknown[]).includes(v.source);

/** The card's `pricing`; the rest of it was checked when the card was saved. */
export const priceLinkOf = (card: Fields): PriceLink | null => (isPriceLink(card['pricing']) ? card['pricing'] : null);

const isSite = (s: string): boolean => (PRICE_SITES as readonly string[]).includes(s);

export const isLinked = (l: PriceLink | null | undefined): l is PriceLink & { readonly source: PriceSite; readonly id: string } => !!l && isSite(l.source) && !!l.id;

export const pairLinked = (p: PricePair | null | undefined): p is PricePair & { readonly id: string } => !!p && isSite(p.source) && !!p.id && !p.off;

/** A pair the person decided on (chose it, or turned that site off), kept when the card is matched again. */
export const keptPair = (p: PricePair | null | undefined): PricePair | null => (p && isSite(p.source) && (p.off || (pairLinked(p) && p.linkedBy === 'user')) ? p : null);

/** Which product a link or pair is, without its card's state (error, candidates, image). */
export const productOf = (l: {
  readonly source: PriceSite;
  readonly id?: string | null | undefined;
  readonly url?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly set?: string | null | undefined;
  readonly linkedBy?: 'auto' | 'user' | null | undefined;
  readonly linkedAt?: string | null | undefined;
}) => ({
  source: l.source,
  id: l.id ?? null,
  url: l.url ?? null,
  title: l.title ?? null,
  set: l.set ?? null,
  linkedBy: l.linkedBy ?? null,
  linkedAt: l.linkedAt ?? null,
});

/** The TCGplayer product the card databases name for the card, as a certain match. */
export function catalogProduct(cat: CatalogQuote | null): Candidate | null {
  const id = cat?.tcgplayer?.productId;
  if (!cat || !id) return null;
  return { source: 'tcgplayer', id, url: `https://www.tcgplayer.com/product/${id}`, title: cat.name, set: cat.set, number: cat.number, usd: cat.tcgplayer?.usd ?? null, thumb: tcgImage(id, 200) };
}

/** The TCGplayer product TCGplayer's own catalog has for the card, as a certain match. */
export function tcgplayerProduct(q: TcgplayerQuote | null): Candidate | null {
  if (!q) return null;
  return { source: 'tcgplayer', id: q.productId, url: q.url, title: q.name, set: q.set, number: q.number, usd: q.usd, thumb: tcgImage(q.productId, 200) };
}

/** The card's Variant names a stamp every copy of the card has, so PriceCharting is matched without it too. */
export const namesEveryCopyStamp = (card: CardForMatch, cat: CatalogQuote | null): boolean => !!cat && withoutStamps(card.variant, cat.everyCopyStamps) !== String(card.variant ?? '');

/** PriceCharting searched at `at` for the card, with no certain match. */
export const notOnPriceCharting = (card: CardForMatch, cat: CatalogQuote | null, at: string): PricePair => ({ source: 'pricecharting', id: null, checkedAt: at, ...(namesEveryCopyStamp(card, cat) ? { stampRead: true } : {}) });

/**
 * A card's `pricing` changed: `replace` starts a fresh link (keeping the picture, the card database's
 * id, the preference and a pair the person decided on); otherwise `link`'s fields are merged in.
 */
export function relinked(pricing: PriceLink | null | undefined, link: Partial<PriceLink>, replace: boolean): Readonly<Record<string, unknown>> {
  const base = replace ? { imageUrl: pricing?.imageUrl ?? null, catalog: pricing?.catalog ?? null, prefer: pricing?.prefer ?? null, pair: keptPair(pricing?.pair) } : (pricing ?? { source: 'none' });
  return { ...base, ...link };
}

/**
 * The card's products from what was asked: PriceCharting's certain match is the main product, with
 * TCGplayer's (`tg`) as its pair; else TCGplayer's; else PriceCharting's candidates to choose from.
 */
export function matchedProducts(
  card: CardForMatch,
  cat: CatalogQuote | null,
  pc: MatchResult | null,
  tg: Candidate | null,
  at: string,
): { readonly match: Candidate | null; readonly candidates: Candidate[]; readonly pair?: PricePair | undefined } {
  if (pc?.match) return { ...pc, pair: tg ? { ...productOf(tg), linkedBy: 'auto', linkedAt: at, checkedAt: at } : undefined };
  if (tg) return { match: tg, candidates: [tg], pair: pc ? notOnPriceCharting(card, cat, at) : undefined };
  return { match: null, candidates: (pc?.candidates ?? []).slice(0, 8) };
}

/** A card's `pricing` with no product: what a dropped link is changed to (matched again). */
export const UNLINKED = { source: 'none', id: null, url: null, title: null, set: null, linkedBy: null, candidates: null, error: null } as const;

/** Which of a card's two links is meant. */
export type Linked = 'main' | 'pair';

type AnyLink = { readonly source?: string | null | undefined; readonly id?: string | null | undefined; readonly title?: string | null | undefined; readonly linkedBy?: string | null | undefined } | null | undefined;

/**
 * The link to a card automatically linked to the PriceCharting product of another plain printing or
 * ball (a Holo card to "[Reverse Holo]" or a Poké Ball card to "[Master Ball]", as matching once
 * allowed, or a card whose Variant was changed to Reverse Holo after it was matched to the plain
 * product): it's dropped so the card's own product is found. Products the person chose stay.
 */
export function wrongPrinting(card: CardForMatch & { readonly pricing?: PriceLink | null | undefined }): Linked | null {
  const wrong = (l: AnyLink) => !!l && l.source === 'pricecharting' && !!l.id && l.linkedBy !== 'user' && (otherPrinting(card.variant, l.title) || otherBall(card.variant, l.title));
  if (!card.pricing) return null;
  return wrong(card.pricing) ? 'main' : wrong(card.pricing.pair) ? 'pair' : null;
}

/**
 * The link of a card of a special variant (a Poké Ball pattern, a stamp, 1st Edition…) automatically
 * linked to the TCGplayer product of the plain card (as the databases named it before variants were
 * read): it's dropped so the card's own product is found. Products the person chose stay.
 */
export function plainProductLinked(card: { readonly pricing?: PriceLink | null | undefined }, cat: CatalogQuote | null): Linked | null {
  if (!cat?.special || !card.pricing) return null;
  const wrong = (l: AnyLink) => !!l && l.source === 'tcgplayer' && !!l.id && l.linkedBy !== 'user' && cat.plainProducts.includes(l.id) && l.id !== cat.tcgplayer?.productId;
  return wrong(card.pricing) ? 'main' : wrong(card.pricing.pair) ? 'pair' : null;
}
