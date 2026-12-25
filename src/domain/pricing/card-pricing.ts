import type { PriceMethod } from '../admin/settings.ts';
import { NO_PRICE } from '../cards/attention.ts';
import { cardLabel, type DetailsStatus } from '../catalog/details.ts';
import type { Fields } from '../ledger/document.ts';
import type { CatalogQuote } from './catalog-quote.ts';
import { thinAutoPrices } from './daily-entries.ts';
import { pricesDisagree } from './disagreement.ts';
import type { PriceLink, PricePair } from './links.ts';
import { catalogMismatch, detailsFromProduct } from './matching.ts';
import { type PcProduct, gradedPrice } from './pricecharting.ts';
import type { BlendResult, PriceBlend } from './price-method.ts';
import { blank, isGraded, type PriceEntry, type PricedCard, preferOf, round2 } from './priced-card.ts';
import { type PriceSite, type ProductInfo, type Quote, SITE_NAME } from './products.ts';
import type { TcgplayerQuote } from './tcgplayer-products.ts';

// The day's price for one card (and for a sealed item) from what its price sources answered, and
// the change it makes to the card.

/** What a price site answered about a product, or why it didn't; `gone`: the product isn't there any more. */
export type Answer = { readonly ok: true; readonly quote: Quote } | { readonly ok: false; readonly message: string; readonly gone: boolean };

type Quotes = Partial<Record<PriceSite, number>>;
/** The card's `pricing` when it names a product. */
type Linked = PriceLink & { readonly source: PriceSite; readonly id: string };

/** Whether the card databases' TCGplayer price is for the product a link names. */
export const fromCatalog = (cat: CatalogQuote | null, l: { readonly id: string; readonly linkedBy?: 'auto' | 'user' | null | undefined }): boolean =>
  !!cat?.tcgplayer && (cat.tcgplayer.productId ? cat.tcgplayer.productId === l.id : l.linkedBy !== 'user');

const pcProductOf = <L extends { readonly source: string }, P extends { readonly source: string }>(link: L | null, pair: P | null): L | P | null => (link?.source === 'pricecharting' ? link : pair?.source === 'pricecharting' ? pair : null);

/** What the pair's answer changes of it: a pair whose product is gone is looked for again next time. */
export function checkedPair(pair: PricePair, answer: Answer, at: string): PricePair | null {
  if (!answer.ok) return answer.gone ? null : { ...pair, checkedAt: at, error: answer.message };
  return { ...pair, checkedAt: at, error: answer.quote.usd == null ? `${SITE_NAME[pair.source]} ${NO_PRICE} of the card.` : null };
}

export interface DayPriceInput {
  readonly link: Linked | null;
  readonly pair: (PricePair & { readonly id: string }) | null;
  readonly main: Answer | null;
  readonly other: Answer | null;
  readonly cat: CatalogQuote | null;
  readonly tcq: TcgplayerQuote | null;
}

export interface DayPrice {
  readonly best: { readonly usd: number; readonly where: string; readonly summary: string } | null;
  /** PriceCharting's price for a graded card's grade, when it has it. */
  readonly graded: { readonly label: string; readonly usd: number; readonly exact: boolean } | null;
  readonly quotes: Quotes;
  /** Sources left out as another set or printing than PriceCharting's product, and why. */
  readonly leftOut: readonly PriceSite[];
  readonly mismatch: string | null;
  readonly disagree: { readonly quotes: Quotes; readonly sig: string; readonly at: string } | null;
}

/**
 * Each source's price for the card today, and the one logged. `pcOut`: why PriceCharting isn't
 * asked at all, or null. A graded card whose graded price couldn't be asked for is `failed`: it
 * keeps its last price instead of being logged at the raw card's.
 */
export function dayPrice(
  card: PricedCard,
  { link, pair, main, other, cat, tcq }: DayPriceInput,
  { blend, method, pcOut, at }: { readonly blend: PriceBlend; readonly method: PriceMethod; readonly pcOut: string | null; readonly at: string },
): { readonly failed: string } | DayPrice {
  const mainQuote = main?.ok ? main.quote : null;
  const otherQuote = other?.ok ? other.quote : null;
  // Each source's price; the highest is logged (the main site's on a tie).
  let quotes: Quotes = {};
  if (link && mainQuote?.usd != null) quotes[link.source] = mainQuote.usd;
  if (pair && otherQuote?.usd != null) quotes[pair.source] = otherQuote.usd;
  // The databases' TCGplayer price for a card with no TCGplayer product of its own (unless the
  // person turned TCGplayer off for it, or chose a product the databases don't name).
  const ownTcg = link?.source === 'tcgplayer' ? link : pair?.source === 'tcgplayer' ? pair : null;
  const tcgOff = link?.pair?.source === 'tcgplayer' && !!link.pair.off;
  if (cat?.tcgplayer && quotes.tcgplayer == null && !tcgOff && (!ownTcg || fromCatalog(cat, ownTcg))) quotes.tcgplayer = cat.tcgplayer.usd;
  // Else TCGplayer's own catalog's price for the card's product (tcgcsv.com).
  const tcgOffAny = tcgOff || (card.pricing?.pair?.source === 'tcgplayer' && !!card.pricing.pair.off);
  if (tcq?.usd != null && quotes.tcgplayer == null && !tcgOffAny && (!ownTcg || ownTcg.id === tcq.productId)) quotes.tcgplayer = tcq.usd;
  // PriceCharting knows every set and variant; the card databases (TCGplayer's
  // prices) have subsets of them. Its price counts only when its card is PriceCharting's
  // product's set and printing; otherwise PriceCharting's price stands alone.
  const pcProduct = pcProductOf(link, pair);
  const mismatch = quotes.pricecharting != null && cat ? catalogMismatch(card, pcProduct, cat.set, (card.details as DetailsStatus | null | undefined)?.parentSet) : null;
  const leftOut = mismatch ? (['tcgplayer'] as const).filter((k) => quotes[k] != null) : [];
  for (const k of leftOut) delete quotes[k];
  // A graded card is worth PriceCharting's price for its grade (the others price raw cards). When
  // PriceCharting has no graded price for it, it gets the raw card's price, as before.
  const pcQuote = link?.source === 'pricecharting' ? mainQuote : pair?.source === 'pricecharting' ? otherQuote : null;
  // PriceCharting didn't answer (paused or failing): its graded price isn't known.
  const pcAsked = link?.source === 'pricecharting' ? main : pair?.source === 'pricecharting' ? other : null;
  if (isGraded(card) && pcAsked && !pcAsked.ok) return { failed: pcAsked.message };
  // Likewise while PriceCharting is paused and the card has no product there to ask (one that
  // couldn't be looked for, or was just found gone and couldn't be matched again). Without a token
  // PriceCharting is never asked, so graded cards get the ungraded price as before.
  if (isGraded(card) && !pcProductOf(link, pair) && pcOut) return { failed: `${pcOut} A graded card keeps its last price until PriceCharting answers.` };
  const graded = isGraded(card) ? gradedPrice(pcQuote?.grades, card.grader, card.grade) : null;
  if (graded) quotes = { pricecharting: graded.usd };
  // The day's price, by the chosen method (public/blend.js): a blend of the sources by default, leaving
  // out one too far from PriceCharting's price. A graded card: PriceCharting's price for its grade.
  const picked = graded ? null : blend.price(quotes, method, preferOf(card));
  const best = graded ? { usd: graded.usd, where: SITE_NAME.pricecharting, summary: '' } : picked && { usd: picked.usd, where: picked.where, summary: picked.summary };
  // Sources that disagree wildly usually mean one of the card's matches is another printing or
  // set (a reprint priced as its original): the card shows in Cards to check until its matches
  // change or the person says the prices are right.
  const sig = [link ? `${link.source}:${link.id}` : '', pair ? `${pair.source}:${pair.id}` : '', cat?.tcgdexId ?? ''].join('|');
  const disagree = !graded && pricesDisagree(quotes) && card.pricesDisagreeIgnored !== sig ? { quotes: { ...quotes }, sig, at } : null;
  return { best, graded, quotes, leftOut, mismatch, disagree };
}

/** Today's automatic entry for the day's price. `fx` is CAD per US dollar. */
export function dailyEntry(
  card: PricedCard,
  day: DayPrice & { readonly best: NonNullable<DayPrice['best']> },
  { link, pair, cat, fx, at, date, id }: { readonly link: Linked | null; readonly pair: PricePair | null; readonly cat: CatalogQuote | null; readonly fx: number; readonly at: string; readonly date: string; readonly id: string },
): PriceEntry {
  const { best, graded, quotes, leftOut, mismatch } = day;
  const { usd, where } = best;
  const list = graded ? `PriceCharting's ${graded.label} price US$${usd.toFixed(2)}${graded.exact ? '' : ` (the nearest it has to ${String(card.grader).trim()} ${String(card.grade).trim()})`}` : best.summary;
  const pcProduct = pcProductOf(link, pair);
  const ungraded = !isGraded(card) || graded ? '' : pcProduct ? ' · no graded price on PriceCharting, so the ungraded price' : ' · no PriceCharting product for its graded price, so the ungraded price';
  return {
    id,
    at,
    type: 'market',
    amount: round2(usd * fx),
    currency: 'CAD',
    date,
    where,
    note: `Daily update${cat?.variant ? ` (${cat.variant})` : ''} · ${list} at ${fx.toFixed(4)}${leftOut.length ? ` · ${leftOut.map((k) => SITE_NAME[k]).join(' and ')} left out: ${mismatch}` : ''}${ungraded}`,
    auto: true,
    usd,
    quotes,
    ...(graded ? { grade: graded.label } : {}),
  };
}

export interface PricedPatchInput {
  readonly link: Linked | null;
  /** What the main site says about the card. */
  readonly info: ProductInfo | null | undefined;
  readonly mainError: string | null;
  /** Whether a price was found. */
  readonly priced: boolean;
  readonly pair: { readonly pair?: PricePair | null } | Record<string, never>;
  readonly disagree: DayPrice['disagree'];
  readonly image: { readonly id: string; readonly url: string } | null;
  readonly cat: CatalogQuote | null;
  /** TCGplayer's own catalog's answer, to fill what's still blank; null when details aren't filled. */
  readonly tcq: TcgplayerQuote | null;
  readonly entry: PriceEntry | null;
  readonly checkedAt: string;
  readonly date: string;
  /** The first day whose daily entries are all kept. */
  readonly cutoff: string;
}

/** The change a day's pricing makes to the card as it is now, and the lines for the log. */
export function pricedPatch(fresh: PricedCard, input: PricedPatchInput): { readonly patch: Fields; readonly notes: readonly string[] } {
  const { link, info, mainError, priced, pair, disagree, image, cat, tcq, entry, checkedAt, date, cutoff } = input;
  const notes: string[] = [];
  const prices = thinAutoPrices(fresh.prices ?? [], date, cutoff);
  if (entry) prices.push(entry);
  const noPrice = link ? `${SITE_NAME[link.source]} ${NO_PRICE} of the card. If it's the wrong product, choose another.` : null;
  const patch: Record<string, unknown> = {
    prices,
    pricing: {
      ...(fresh.pricing ?? { source: 'none' }),
      checkedAt,
      error: link ? (mainError ?? (priced ? null : noPrice)) : (fresh.pricing?.error ?? null),
      ...pair,
      disagree,
      ...(image ? { imageUrl: image.url } : {}),
      ...(cat ? { catalog: { tcgdexId: cat.tcgdexId } } : {}),
    },
    updatedAt: checkedAt,
  };
  if (image) patch['officialImageId'] = image.id;
  // The product's set (and release date, when PriceCharting gives one), for cards that lack them
  // (or that the person matched to a product from another set).
  if (link && info) {
    const d = detailsFromProduct({ ...fresh, ...patch }, info, link.linkedBy === 'user');
    if (d.filled.length) {
      Object.assign(patch, d.patch);
      const was = d.patch['set'] && !String(fresh.set ?? '').trim() ? '' : d.patch['set'] ? ` (was ${String(fresh.set)})` : '';
      notes.push(`${cardLabel(fresh)}: ${d.filled.map((f) => `${f} ${d.patch[f]}`).join(', ')}${was} from ${SITE_NAME[link.source]}`);
    }
  }
  // What's still blank (rarity, release date), from TCGplayer's own catalog.
  if (tcq) {
    const filled = (['rarity', 'released'] as const).filter((f) => blank(fresh[f]) && blank(patch[f]) && !blank(tcq[f]));
    for (const f of filled) patch[f] = tcq[f];
    if (filled.length) notes.push(`${cardLabel(fresh)}: ${filled.map((f) => `${f} ${String(patch[f])}`).join(', ')} from TCGplayer`);
  }
  return { patch, notes };
}

/** A sealed item's price from its two sites, combined by the price method as a card's are. */
export function sealedDayPrice({ tcgUsd, pcUsd }: { readonly tcgUsd: number | null; readonly pcUsd: number | null }, { blend, method }: { readonly blend: PriceBlend; readonly method: PriceMethod }): { readonly quotes: Quotes; readonly picked: BlendResult | null } {
  const quotes: Quotes = {};
  if (tcgUsd != null) quotes.tcgplayer = tcgUsd;
  if (pcUsd != null) quotes.pricecharting = pcUsd;
  return { quotes, picked: blend.price(quotes, method) };
}

export function sealedEntry(picked: BlendResult, quotes: Quotes, { fx, at, date, id }: { readonly fx: number; readonly at: string; readonly date: string; readonly id: string }): PriceEntry {
  return { id, at, type: 'market', amount: round2(picked.usd * fx), currency: 'CAD', date, where: picked.where, note: `Daily update · ${picked.summary} at ${fx.toFixed(4)}`, auto: true, usd: picked.usd, quotes };
}

export interface SealedPatchInput {
  readonly entry: PriceEntry | null;
  readonly tcgError: string | null;
  readonly pcError: string | null;
  /** Whether the item has a PriceCharting product that was asked about. */
  readonly pcLinked: boolean;
  readonly pcProduct: PcProduct | null;
  readonly image: { readonly id: string; readonly url: string } | null;
  readonly checkedAt: string;
  readonly date: string;
  readonly cutoff: string;
}

/** The change a day's pricing makes to a sealed item as it is now. */
export function sealedPatch(fresh: PricedCard, input: SealedPatchInput): Fields {
  const { entry, tcgError, pcError, pcLinked, pcProduct, image, checkedAt, date, cutoff } = input;
  const prices = thinAutoPrices(fresh.prices ?? [], date, cutoff);
  if (entry) prices.push(entry);
  const freshPair = fresh.pricing?.pair;
  const pricing: PriceLink | { readonly source: 'none' } = fresh.pricing ?? { source: 'none' };
  return {
    prices,
    pricing: {
      ...pricing,
      checkedAt,
      error: tcgError,
      ...(image ? { imageUrl: image.url } : {}),
      ...(pcLinked && freshPair
        ? {
            pair: {
              ...freshPair,
              // A product chosen by its id (a CSV import) has no name yet: PriceCharting's gives it one.
              ...(!String(freshPair.title ?? '').trim() && pcProduct ? { title: pcProduct.title, set: pcProduct.set } : {}),
              checkedAt,
              error: pcError,
            },
          }
        : {}),
    },
    updatedAt: checkedAt,
    ...(image ? { officialImageId: image.id } : {}),
  };
}
