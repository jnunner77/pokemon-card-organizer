import { norm } from '../catalog/names.ts';
import { sealedTypeOf } from '../catalog/sealed-products.ts';
import type { Candidate, Quote } from './products.ts';

// What PriceCharting's products mean: which can be a sealed item, the price of a graded card,
// and the addresses and price guide names they're found by.

const PC = 'https://www.pricecharting.com';

/** A PriceCharting product as the binder uses it: a candidate for matching, with its prices. */
export interface PcProduct extends Candidate {
  /** A caller's own copy of an answer, which it may rename (answers are copies). */
  title: string;
  /** Graded prices in US$, by label ("PSA 10", "Grade 9"); empty when the subscription has none. */
  readonly grades: Readonly<Record<string, number>>;
  readonly released: string | null;
}

/** A product's page, for "view" links (the address PriceCharting asks apps to link to). */
export const pcUrl = (id: string) => `${PC}/game/${encodeURIComponent(id)}`;

/** One of PriceCharting's prices for a graded card: its key in the API, label, and the grade it is for. */
interface Grade {
  key: string;
  label: string;
  grade: number;
  /** Only that grader's cards (the 10s are priced per grader). */
  grader?: string;
  /** CGC's Pristine 10 and Beckett's Black Label 10: only for a grade that says so. */
  special?: 'pristine' | 'black';
}
/** PriceCharting's graded prices for cards, as its API names them. */
export const GRADES: readonly Grade[] = [
  { key: 'condition-9-price', label: 'Grade 1', grade: 1 },
  { key: 'condition-10-price', label: 'Grade 2', grade: 2 },
  { key: 'condition-13-price', label: 'Grade 3', grade: 3 },
  { key: 'condition-14-price', label: 'Grade 4', grade: 4 },
  { key: 'condition-15-price', label: 'Grade 5', grade: 5 },
  { key: 'condition-16-price', label: 'Grade 6', grade: 6 },
  { key: 'cib-price', label: 'Grade 7', grade: 7 },
  { key: 'new-price', label: 'Grade 8', grade: 8 },
  { key: 'graded-price', label: 'Grade 9', grade: 9 },
  { key: 'box-only-price', label: 'Grade 9.5', grade: 9.5 },
  { key: 'manual-only-price', label: 'PSA 10', grade: 10, grader: 'PSA' },
  { key: 'bgs-10-price', label: 'BGS 10', grade: 10, grader: 'BGS' },
  { key: 'condition-17-price', label: 'CGC 10', grade: 10, grader: 'CGC' },
  { key: 'condition-18-price', label: 'SGC 10', grade: 10, grader: 'SGC' },
  { key: 'condition-21-price', label: 'TAG 10', grade: 10, grader: 'TAG' },
  { key: 'condition-22-price', label: 'ACE 10', grade: 10, grader: 'ACE' },
  { key: 'condition-19-price', label: 'CGC 10 Pristine', grade: 10, grader: 'CGC', special: 'pristine' },
  { key: 'condition-20-price', label: 'BGS 10 Black Label', grade: 10, grader: 'BGS', special: 'black' },
];

/** What the update reads from a product: its ungraded price, graded prices and set (PriceCharting's API has no pictures). */
export const quoteOf = (p: PcProduct): Quote => ({ usd: p.usd, image: null, info: { set: p.set || null, released: p.released, rarity: null }, grades: p.grades });

/** PriceCharting's products that can be a sealed item: those without a card number, boxes, ETBs, packs and tins first. */
export function sealedCandidates(list: readonly PcProduct[], limit = 12): PcProduct[] {
  const rank = (p: PcProduct) => (sealedTypeOf(p.title) === 'other' ? 1 : 0);
  return list
    .filter((p) => !p.number)
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i)
    .map((x) => x.p)
    .slice(0, limit);
}

/**
 * PriceCharting's price for a graded card: the price for its grader and grade, or else the nearest
 * grade PriceCharting has (a 10 by another grader before a 9.5, and the lower of two equally near
 * grades). Null for a card that isn't graded, or when PriceCharting has no graded price at all.
 */
export function gradedPrice(grades: Readonly<Record<string, number>> | null | undefined, grader: unknown, gradeText: unknown): { label: string; usd: number; exact: boolean } | null {
  const by = String(grader ?? '').trim().toUpperCase().replace(/^BECKETT$/, 'BGS');
  const text = String(gradeText ?? '').toLowerCase();
  const num = Number(text.match(/\d{1,2}(?:\.\d)?/)?.[0]);
  if (!by || by === 'RAW' || !(num >= 1 && num <= 10)) return null;
  const special = /pristine/.test(text) ? 'pristine' : /black/.test(text) ? 'black' : undefined;
  const priced = GRADES.filter((g) => grades?.[g.label] != null);
  // The grade PriceCharting prices it as: 7 and 7.5 are "Grade 7", 8 and 8.5 "Grade 8"; a 10 is its grader's own.
  const own = (g: Grade) =>
    num >= 10 ? g.grade === 10 && g.grader === by && g.special === (special && g.grader === by ? special : undefined) : g.grade === (num >= 7 && num < 9 ? Math.floor(num) : num) && !g.grader;
  const exact = priced.find(own);
  if (exact) return { label: exact.label, usd: grades?.[exact.label] ?? 0, exact: true };
  // Pristine and Black Label 10s are worth more than a plain 10: never another card's price.
  const near = priced
    .filter((g) => !g.special || (g.special === special && g.grader === by))
    .map((g) => ({ g, d: Math.abs(g.grade - num), rank: g.grader === by ? 0 : g.grader === 'PSA' ? 1 : g.grader ? 2 : 0 }))
    .sort((a, b) => a.d - b.d || a.rank - b.rank || a.g.grade - b.g.grade);
  const hit = near[0]?.g;
  return hit ? { label: hit.label, usd: grades?.[hit.label] ?? 0, exact: false } : null;
}

/**
 * A product address saved when the binder read PriceCharting's pages
 * ("/game/pokemon-scarlet-&amp;-violet-151/lapras-131"), as words to search the API for, and a
 * test for the product it named. Null for an API product id.
 */
export function oldAddress(id: string): { query: string; is: (p: Candidate) => boolean } | null {
  const raw = id.replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&#43;/g, '+');
  const m = /^\/game\/([^/?#\s]+)\/([^/?#\s]+)$/.exec(raw);
  if (!m) return null;
  const part = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const [set, product] = [part(m[1] ?? ''), part(m[2] ?? '')];
  return {
    query: `${product.replace(/-/g, ' ')} ${set.replace(/-/g, ' ')}`.replace(/\s+/g, ' ').trim(),
    is: (p) => norm(p.set) === norm(set) && norm(`${p.title}${p.number}`) === norm(product),
  };
}

/** "051/165" and "#51" → "51", "TG03/TG30" → "tg3": a card number to compare. */
export const numberKey = (v: unknown): string => {
  const n = norm(String(v ?? '').split('/')[0] ?? '');
  const m = /^([a-z]*)0*(\d+)([a-z]*)$/.exec(n);
  return m ? `${m[1]}${m[2]}${m[3]}` : n;
};

/** A price guide product with the card's name (without its bracket): the comparison a search for the card would make. */
export const isGuideMatch = (card: { readonly name?: unknown }, product: { readonly title: string }): boolean => norm(product.title.replace(/\s*\[[^\]]*\]\s*/g, ' ')) === norm(String(card.name ?? ''));
