import type { SealedType } from '../cards/card-fields.ts';
import type { JapaneseSet } from './japanese.ts';
import { isoDate } from './names.ts';
import { extended, setName, type TcgGroup, type TcgGroupContents, type TcgPrice, type TcgProduct, tcgImage, tcgplayerUrl } from './tcgplayer.ts';

// Sealed products in TCGplayer's catalog (tcgcsv.com): the ones without a card number, and the
// market price TCGplayer shows for them.

/** A product with no card number is sealed (booster boxes, ETBs, packs, tins…), except code cards. */
export const isSealedProduct = (p: TcgProduct): boolean => extended(p, 'Number') === null && !/\bcode card\b/i.test(p.name);

/** The kind of sealed product a name says it is. */
export function sealedTypeOf(name: string): SealedType {
  if (/elite trainer box|\betb\b/i.test(name)) return 'etb';
  if (/booster bundle/i.test(name)) return 'other';
  if (/booster box|booster display|display box/i.test(name)) return 'booster-box';
  if (/\btin\b/i.test(name)) return 'tin';
  if (/booster pack|sleeved booster|blister|\bpacks?\b/i.test(name)) return 'pack';
  if (/collection|\bbox\b/i.test(name)) return 'collection-box';
  return 'other';
}

/** TCGplayer's market price in US dollars for a product: the Normal printing's, else the first with one. */
export function sealedMarketUsd(prices: readonly TcgPrice[], productId: number): number | null {
  const rows = prices.filter((p) => p.productId === productId && typeof p.marketPrice === 'number' && p.marketPrice > 0);
  const row = rows.find((p) => p.subTypeName === 'Normal') ?? rows[0];
  return row && typeof row.marketPrice === 'number' ? Math.round(row.marketPrice * 100) / 100 : null;
}

export interface SealedSet {
  readonly id: number;
  readonly name: string;
  readonly set: string;
  readonly code: string | null;
  readonly released: string | null;
}

export const sealedSet = (g: TcgGroup): SealedSet => ({
  id: g.groupId,
  name: g.name,
  set: setName(g),
  code: g.abbreviation ?? null,
  released: isoDate(g.publishedOn),
});

/** TCGplayer's sets, newest first, then by name. */
export function sealedSets(groups: readonly TcgGroup[]): SealedSet[] {
  return groups.map(sealedSet).sort((a, b) => (b.released ?? '').localeCompare(a.released ?? '') || a.name.localeCompare(b.name));
}

export interface SealedProduct {
  readonly productId: number;
  readonly name: string;
  readonly type: SealedType;
  readonly usd: number | null;
  readonly imageUrl: string;
  readonly url: string;
}

const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const queryWords = (q: string): string[] => fold(q).split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);

/** Whether the text has every wanted word, in any order, ignoring accents and punctuation (also across spaces: "boosterbox"). */
const matchesAll = (text: string, wanted: readonly string[]): boolean => {
  const spaced = fold(text).replace(/[^\p{L}\p{N}\s]/gu, '');
  const flat = spaced.replace(/\s+/g, '');
  return wanted.every((w) => spaced.includes(w) || flat.includes(w));
};

/** A set's sealed products whose names have every word of `query` (in any order). */
export function sealedProducts(contents: TcgGroupContents, query: string, limit = 200): { products: SealedProduct[]; more: boolean } {
  const wanted = queryWords(query);
  const found = contents.products
    .filter(isSealedProduct)
    .filter((p) => matchesAll(p.name, wanted))
    .map((p): SealedProduct => ({
      productId: p.productId,
      name: p.name,
      type: sealedTypeOf(p.name),
      usd: sealedMarketUsd(contents.prices, p.productId),
      imageUrl: p.imageUrl ?? tcgImage(p.productId, 200),
      url: p.url ?? tcgplayerUrl(p.productId),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { products: found.slice(0, limit), more: found.length > limit };
}

// ---- every set's sealed products (the index) -------------------------------------------------

/** TCGplayer's set as the catalog indexes keep it. */
export type IndexedSet = JapaneseSet;

/** One sealed product as the index keeps it. */
export interface SealedIndexItem {
  readonly productId: number;
  readonly name: string;
}

/** Most sealed products one set may add to the index. */
export const MAX_SEALED_PER_SET = 1000;

/** The sealed products among a set's products, as the index keeps them. */
export function sealedItemsOf(products: readonly TcgProduct[]): SealedIndexItem[] {
  return products
    .filter(isSealedProduct)
    .map((p) => ({ productId: p.productId, name: p.name }))
    .slice(0, MAX_SEALED_PER_SET);
}

/** What the sealed index keeps and saves. */
export interface SealedIndexData {
  readonly version: 1;
  /** When the last complete build or refresh finished (ISO); null while the first build hasn't. */
  readonly completedAt: string | null;
  readonly sets: readonly { readonly set: IndexedSet; readonly items: readonly SealedIndexItem[] }[];
}

export const sealedSetOfIndexed = (s: IndexedSet): SealedSet => ({ id: s.groupId, name: s.fullName, set: s.name, code: s.code, released: s.released });

/** A sealed product found without choosing a set: it says which set it's in. */
export interface SealedProductInSet extends SealedProduct {
  readonly set: SealedSet;
}

/** Sealed products in any indexed set whose name, set name or set code have every word of `query`; newest set first. */
export function searchAllSealed(sets: SealedIndexData['sets'], query: string, limit = 100): { products: SealedProductInSet[]; more: boolean } {
  const wanted = queryWords(query);
  if (wanted.length === 0) return { products: [], more: false };
  const found: SealedProductInSet[] = [];
  for (const { set, items } of sets) {
    for (const item of items) {
      if (!matchesAll(`${item.name} ${set.name} ${set.fullName} ${set.code ?? ''}`, wanted)) continue;
      found.push({
        productId: item.productId,
        name: item.name,
        type: sealedTypeOf(item.name),
        usd: null,
        imageUrl: tcgImage(item.productId, 200),
        url: tcgplayerUrl(item.productId),
        set: sealedSetOfIndexed(set),
      });
    }
  }
  found.sort((a, b) => (b.set.released ?? '').localeCompare(a.set.released ?? '') || a.name.localeCompare(b.name) || a.productId - b.productId);
  return { products: found.slice(0, limit), more: found.length > limit };
}
