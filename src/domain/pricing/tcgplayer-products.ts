import { similarity } from '../catalog/names.ts';
import { chooseVariant, pickPrinting, type Printing, printingOf } from '../catalog/printings.ts';
import { mapRarity } from '../catalog/rarity.ts';
import type { TcgdexCard } from '../catalog/tcgdex.ts';
import { extended, ownNumber, productName, setName, type TcgGroup, type TcgPrice, type TcgProduct } from '../catalog/tcgplayer.ts';
import { releaseDate } from './products.ts';

// Finding a card's product in TCGplayer's own catalog (tcgcsv.com): which sets to look in, which
// product is the card, and its price for the card's printing.

/** What TCGplayer's catalog says about a card: its product, set, price for its printing, rarity and release date. */
export interface TcgplayerQuote {
  readonly productId: string;
  /** The product's name and number as TCGplayer lists them ("Snorlax", "TG10/TG30"). */
  readonly name: string;
  readonly number: string;
  /** The set, without TCGplayer's series prefix ("SWSH11: Lost Origin Trainer Gallery" → "Lost Origin Trainer Gallery"). */
  readonly set: string;
  readonly url: string;
  /** TCGplayer's market price in US$ for the card's printing; null when it has none today. */
  readonly usd: number | null;
  readonly rarity: string | null;
  readonly released: string | null;
}

/** What a card says about itself, for finding it. */
export interface TcgplayerCard {
  readonly name?: unknown;
  readonly set?: unknown;
  readonly setCode?: unknown;
  readonly number?: unknown;
  readonly variant?: unknown;
  readonly rarity?: unknown;
  /** The set TCGdex has it in, when it found it. */
  readonly tcgdexSet?: string | null | undefined;
}

const fold = (s: unknown) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
/**
 * Whether a product's bracket names the card's variant: none for a plain card ("Reverse Holo" is a
 * printing of the same product), the same pattern or stamp for a special one ("Poke Ball" and
 * "(Poke Ball Pattern)"). TCGdex's way of reading a Variant (catalog/printings.ts) tells them apart.
 */
export function variantFits(cardVariant: unknown, productVariant: string): boolean {
  const none: TcgdexCard = { id: '', localId: '', name: '', set: { id: '', name: '' }, variants_detailed: [] };
  const card = chooseVariant(none, cardVariant);
  if (!productVariant.trim()) return !card.special;
  if (!card.special) return false;
  // The product's bracket read as a TCGdex variant's features: both must name the same thing.
  const asVariant = (text: string) => fold(text.replace(/\b(pattern|stamp(ed)?|holo(foil)?|reverse|foil)\b/gi, ''));
  const a = asVariant(String(cardVariant ?? '')), b = asVariant(productVariant);
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
}

/** The sets a card could be in, best first: its own set's name (or TCGdex's) or code, then sets that start or end with it (a Trainer Gallery, "151" for "Scarlet & Violet 151"). */
export function candidateGroups(groups: readonly TcgGroup[], card: TcgplayerCard): TcgGroup[][] {
  const names = [card.set, card.tcgdexSet].map(fold).filter(Boolean);
  const code = fold(card.setCode);
  if (!names.length && !code) return [];
  const exact = groups.filter((g) => names.includes(fold(setName(g))) || names.includes(fold(g.name)) || (!!code && fold(g.abbreviation) === code));
  const near = groups.filter((g) => !exact.includes(g) && names.some((n) => n.length >= 3 && (fold(setName(g)).startsWith(n) || fold(setName(g)).endsWith(n))));
  return [exact, near].filter((t) => t.length);
}

/** The card's product in a set: the same number and name, and a bracket that names its variant (or none). Null unless exactly one fits. */
export function chooseProduct(products: readonly TcgProduct[], card: TcgplayerCard, productId?: string | null): TcgProduct | null {
  if (productId) return products.find((p) => String(p.productId) === productId) ?? null;
  const want = ownNumber(card.number);
  if (!want || !fold(card.name)) return null;
  const fits = products.filter((p) => {
    const n = extended(p, 'Number');
    if (!n || ownNumber(n) !== want) return false;
    const { base, variant } = productName(p.name);
    return (fold(base) === fold(card.name) || similarity(base, String(card.name)) >= 0.85) && variantFits(card.variant, variant);
  });
  const [only] = fits;
  return fits.length === 1 && only ? only : null;
}

/** TCGplayer's market price (US$) for the card's printing: the same kind first (a pattern is listed as holofoil), then, unless strict, the others. */
export function tcgPrice(prices: readonly TcgPrice[], productId: number, want: Printing, special: boolean): number | null {
  const list: Record<string, { market: number | null }> = {};
  for (const p of prices) if (p.productId === productId) list[p.subTypeName] = { market: typeof p.marketPrice === 'number' && p.marketPrice > 0 ? Math.round(p.marketPrice * 100) / 100 : null };
  const priced = (v: { market: number | null }) => v.market != null;
  const hit = special ? pickPrinting(list, { kind: 'holo', first: want.first, strict: false }, priced) : pickPrinting(list, want, priced);
  return hit?.market ?? null;
}

/** More sets than this to look through means the card's set name says too little. */
export const MAX_SETS_TO_SEARCH = 4;

/** What a card's product (found in `group`, with that set's prices) says about it. */
export function tcgplayerQuote(group: TcgGroup, product: TcgProduct, prices: readonly TcgPrice[], card: TcgplayerCard): TcgplayerQuote {
  const special = !!productName(product.name).variant;
  return {
    productId: String(product.productId),
    name: productName(product.name).base,
    number: extended(product, 'Number') ?? '',
    set: setName(group),
    url: product.url ?? `https://www.tcgplayer.com/product/${product.productId}`,
    usd: tcgPrice(prices, product.productId, printingOf(card.variant, card.rarity), special),
    rarity: mapRarity(extended(product, 'Rarity')),
    released: releaseDate(group.publishedOn ?? ''),
  };
}
