import { PRICE_PREFERENCES } from '../cards/card-fields.ts';
import { isSealed } from '../cards/sealed.ts';
import type { Fields } from '../ledger/document.ts';
import { err, ok, type Result } from '#shared/result.ts';
import { isLinked, keptPair, pairLinked, type PricePair, priceLinkOf, productOf, relinked } from './links.ts';
import { variantFromProduct } from './matching.ts';
import { pcUrl } from './pricecharting.ts';
import { otherSite, PRICE_SITES, type PriceSite } from './products.ts';

// What a person chose for a card's prices: a product, automatic pricing off (or on again), the
// other site off (or on again), or TCGplayer's price alone (or the ledger's method again).

export interface ChosenProduct {
  readonly source: PriceSite;
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly set: string;
}

export type ProductChoice = { readonly source: 'off' | 'auto' } | { readonly pair: 'off' | 'auto' } | { readonly prefer: (typeof PRICE_PREFERENCES)[number] | 'method' } | ChosenProduct;

export type InvalidChoice = { readonly code: 'INVALID_CHOICE'; readonly message: string };

const invalid = (message: string) => err<InvalidChoice>({ code: 'INVALID_CHOICE', message });

const isObject = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);

/** A chosen product's text fields, their most characters, in the order they're checked. */
const LIMITS = { id: 300, url: 500, title: 300, set: 200 } as const;

/** The choice as the page sent it. */
export function productChoiceFrom(raw: unknown): Result<ProductChoice, InvalidChoice> {
  if (!isObject(raw)) return invalid('Invalid input');
  const { source, pair, prefer } = raw;
  const off = oneOf(['off', 'auto'], source);
  if (off) return ok({ source: off });
  const other = oneOf(['off', 'auto'], pair);
  if (other) return ok({ pair: other });
  const preferred = oneOf([...PRICE_PREFERENCES, 'method'], prefer);
  if (preferred) return ok({ prefer: preferred });
  const site = oneOf(PRICE_SITES, source);
  const { id, url, title, set } = raw;
  const text = (v: unknown): v is string | undefined => v === undefined || typeof v === 'string';
  if (!site || typeof id !== 'string' || !text(url) || !text(title) || !text(set)) return invalid('Invalid input');
  const chosen: ChosenProduct = { source: site, id, url: url ?? '', title: title ?? '', set: set ?? '' };
  if (!id) return invalid('Too small: expected string to have >=1 characters');
  for (const [field, max] of Object.entries(LIMITS)) {
    if ((chosen[field as keyof typeof LIMITS] ?? '').length > max) return invalid(`Too big: expected string to have <=${max} characters`);
  }
  return ok(chosen);
}

export type LinkError = { readonly code: 'SEALED_KEEPS_PRODUCT' } | { readonly code: 'NOT_MATCHED' };

export interface LinkChange {
  /** The card's new fields. */
  readonly patch: Fields;
  /** Price the card again now (not when automatic pricing was just turned off). */
  readonly priceNow: boolean;
  /** The Variant the chosen product names, when it became the card's. */
  readonly variant: string | null;
}

/**
 * What a choice made at `at` changes on a card. A product chosen on the card's other site becomes
 * its pair; PriceCharting's, when chosen, is always the main one.
 */
export function linkChange(card: Fields, choice: ProductChoice, at: string): Result<LinkChange, LinkError> {
  if (isSealed(card)) return err({ code: 'SEALED_KEEPS_PRODUCT' });
  const p = priceLinkOf(card);
  const changed = (pricing: Readonly<Record<string, unknown>>, priceNow = true) => ok({ patch: { pricing }, priceNow, variant: null });
  if ('prefer' in choice) return changed(relinked(p, { prefer: choice.prefer === 'tcgplayer' ? 'tcgplayer' : null }, false));
  if ('pair' in choice) {
    if (!isLinked(p)) return err({ code: 'NOT_MATCHED' });
    return changed(relinked(p, { pair: choice.pair === 'off' ? { source: otherSite(p.source), off: true, checkedAt: at } : null }, false));
  }
  if (!('id' in choice)) {
    if (choice.source === 'off') return changed(relinked(p, { source: 'off', checkedAt: at, error: null, candidates: null }, true), false);
    return changed(relinked(p, { source: 'none', candidates: null, error: null }, true));
  }

  const links: Partial<Record<PriceSite, PricePair | null>> = {};
  if (p?.pair && PRICE_SITES.includes(p.pair.source)) links[p.pair.source] = p.pair;
  if (isLinked(p)) links[p.source] = productOf(p);
  const before = links[choice.source];
  const chosen: PricePair = { ...productOf(choice), linkedBy: 'user', linkedAt: at };
  links[choice.source] = chosen;
  // Correcting a match: the other site's automatic match was for the old product, so it's looked for again.
  const o = otherSite(choice.source);
  if (pairLinked(before) && before.id !== choice.id && links[o] && !keptPair(links[o])) links[o] = null;
  const mainSite: PriceSite = pairLinked(links.pricecharting) ? 'pricecharting' : choice.source;
  const mainLink = links[mainSite] ?? chosen;
  // The person said this product is their card, so a variant in its title is the card's variant.
  const variant = variantFromProduct(card, choice.title);
  const pricing = { imageUrl: p?.imageUrl ?? null, prefer: p?.prefer ?? null, ...productOf(mainLink), candidates: null, error: null, pair: links[otherSite(mainSite)] ?? null };
  return ok({ patch: { pricing, ...(variant ? { variant } : {}) }, priceNow: true, variant });
}

/** A sealed item's PriceCharting product as chosen. */
export interface SealedProduct {
  readonly id: string;
  readonly title: string;
  readonly set: string;
}

export type SealedChoiceError = {
  readonly code: 'SEALED_HAS_NO_PREFERENCE' | 'SOLD_OR_TRADED' | 'SEALED_KEEPS_PRODUCT' | 'INVALID_PRODUCT_ID' | 'NOT_LINKED_TO_TCGPLAYER';
};

/**
 * What a choice means for a sealed item: it keeps its TCGplayer product, and only its PriceCharting
 * product can be chosen (or dropped: null).
 */
export function sealedChoice(card: Fields, choice: ProductChoice): Result<SealedProduct | null, SealedChoiceError> {
  if ('prefer' in choice) return err({ code: 'SEALED_HAS_NO_PREFERENCE' });
  if (card['status'] === 'sold' || card['status'] === 'traded') return err({ code: 'SOLD_OR_TRADED' });
  if ('pair' in choice && choice.pair === 'off') return ok(null);
  if (!('id' in choice) || choice.source !== 'pricecharting') return err({ code: 'SEALED_KEEPS_PRODUCT' });
  if (!/^\d{1,12}$/.test(choice.id)) return err({ code: 'INVALID_PRODUCT_ID' });
  const link = priceLinkOf(card);
  if (!(link?.source === 'tcgplayer' && link.id && link.groupId)) return err({ code: 'NOT_LINKED_TO_TCGPLAYER' });
  return ok({ id: choice.id, title: choice.title, set: choice.set });
}

/** Whether two items are the same TCGplayer product, which share a PriceCharting product. */
export function sameSealedProduct(a: Fields, b: Fields): boolean {
  const x = priceLinkOf(a);
  const y = priceLinkOf(b);
  return x?.source === 'tcgplayer' && x.id === y?.id && x.groupId === y?.groupId;
}

/** The pair a chosen PriceCharting product makes for a sealed item; null: none. */
export const sealedPair = (product: SealedProduct | null, at: string): PricePair | null =>
  product ? { source: 'pricecharting', id: product.id, url: pcUrl(product.id), title: product.title, set: product.set, linkedBy: 'user', linkedAt: at, checkedAt: null, error: null } : null;
