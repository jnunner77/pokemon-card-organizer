import { chooseVariant, everyCopyStamps, featuresOf, printingOf, tcgdexTcgplayer, variantLabel, variantPrices } from '../catalog/printings.ts';
import type { TcgdexCard } from '../catalog/tcgdex.ts';

// What TCGdex says about one card today, priced as the card's own variant.

export interface CatalogQuote {
  readonly tcgdexId: string;
  /** TCGplayer's market price in US$ for the card's printing, and its TCGplayer product. */
  readonly tcgplayer: { readonly usd: number; readonly productId: string | null } | null;
  /** The TCGplayer product of the card's printing, even on a day TCGplayer has no price for it (its picture stands in). */
  readonly tcgplayerProduct: string | null;
  /** TCGdex's own picture (600×825), the last to try for a card with none. */
  readonly fallbackImage: string | null;
  /** The card's Variant names more than a plain printing (a pattern, stamp, edition…). */
  readonly special: boolean;
  /** No TCGdex variant fits the card's Variant: TCGdex's prices aren't used for it. */
  readonly unknownVariant: boolean;
  /** The TCGdex variant priced, in words (for a special one). */
  readonly variant: string | null;
  /** The anniversary stamps every copy of the card has, which don't make it another product on PriceCharting. */
  readonly everyCopyStamps: string[];
  /** TCGplayer products of the card's plain printings: an automatic link to one of these is wrong for a special variant. */
  readonly plainProducts: string[];
  /** The card's name and set as TCGdex has them, for naming a TCGplayer product found this way. */
  readonly name: string;
  readonly set: string;
  readonly number: string;
}

/** Today's quote for the card `td` (TCGdex's answer for `tcgdexId`), priced as the card's own variant. */
export function catalogQuoteFrom(td: TcgdexCard, tcgdexId: string, card: { readonly variant?: unknown; readonly rarity?: unknown }): CatalogQuote {
  // The card's own variant's prices; TCGdex's card-wide lists only for a card with no variant list.
  const want = printingOf(card.variant, card.rarity);
  const chosen = chooseVariant(td, card.variant);
  const own = chosen.variant ? variantPrices(chosen.variant) : null;
  const tcgplayer = chosen.unknown ? null : own ? own.tcgplayer : tcgdexTcgplayer(td, want);
  const plainProducts = [
    ...(td.variants_detailed ?? []).filter((v) => !featuresOf(v).length).map((v) => v.thirdParty?.tcgplayer),
    ...Object.values(td.pricing?.tcgplayer ?? {}).map((v) => (typeof v === 'object' && v ? v.productId : undefined)),
  ]
    .filter((n): n is number => typeof n === 'number')
    .map((n) => String(Math.trunc(n)));
  return {
    tcgdexId,
    tcgplayer,
    tcgplayerProduct: chosen.unknown ? null : (tcgplayer?.productId ?? (chosen.variant?.thirdParty?.tcgplayer ? String(Math.trunc(chosen.variant.thirdParty.tcgplayer)) : null)),
    fallbackImage: td.image ? `${td.image}/high.png` : null,
    special: chosen.special,
    unknownVariant: chosen.unknown,
    variant: chosen.special && chosen.variant ? variantLabel(chosen.variant) : null,
    everyCopyStamps: everyCopyStamps(td),
    plainProducts: [...new Set(plainProducts)],
    name: td.name,
    set: td.set.name,
    number: td.localId,
  };
}
