import { PAIR_SOURCES } from '../cards/card-fields.ts';

// The products the price sites list, and what they say about a card.

/** The price sites a card is matched on. */
export const PRICE_SITES = PAIR_SOURCES;
export type PriceSite = (typeof PRICE_SITES)[number];

export const SITE_NAME: Readonly<Record<PriceSite, string>> = { pricecharting: 'PriceCharting', tcgplayer: 'TCGplayer' };

export const otherSite = (s: PriceSite): PriceSite => (s === 'pricecharting' ? 'tcgplayer' : 'pricecharting');

export interface Candidate {
  readonly source: PriceSite;
  /** The product id: PriceCharting's ("5809512") or TCGplayer's ("517045"). */
  readonly id: string;
  readonly url: string;
  /** Card name as the source shows it, with any variant in brackets: "Pikachu [Holo]". */
  readonly title: string;
  readonly set: string;
  readonly number: string;
  readonly usd: number | null;
  /** Small picture for choosing between candidates. */
  readonly thumb: string | null;
}

export interface Quote {
  readonly usd: number | null;
  /** Largest available image of the card. */
  readonly image: string | null;
  /** What the price site says about the card, for filling in its details. */
  readonly info?: ProductInfo | null | undefined;
  /** PriceCharting's graded prices in US$, by grade ("PSA 10", "Grade 9.5"), when it has them. */
  readonly grades?: Readonly<Record<string, number>> | null | undefined;
}

/** A product's set, release date (YYYY-MM-DD) and rarity, as the price site lists them. */
export interface ProductInfo {
  readonly set: string | null;
  readonly released: string | null;
  readonly rarity: string | null;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** "December 1, 2023" → "2023-12-01"; "2023-11-17T00:00:00Z" → "2023-11-17"; anything else → null. */
export function releaseDate(s: unknown): string | null {
  const t = String(s ?? '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const m = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(t);
  const month = m ? MONTHS.indexOf((m[1] ?? '').toLowerCase()) : -1;
  if (!m || month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${(m[2] ?? '').padStart(2, '0')}`;
}
