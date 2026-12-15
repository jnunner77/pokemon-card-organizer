import type { SealedType } from '../cards/card-fields.ts';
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

/** A set's sealed products whose names have every word of `query` (in any order). */
export function sealedProducts(contents: TcgGroupContents, query: string, limit = 200): { products: SealedProduct[]; more: boolean } {
  const wanted = queryWords(query);
  const found = contents.products
    .filter(isSealedProduct)
    .filter((p) => {
      const name = fold(p.name).replace(/[^\p{L}\p{N}\s]/gu, '');
      const flat = name.replace(/\s+/g, '');
      return wanted.every((w) => name.includes(w) || flat.includes(w));
    })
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
