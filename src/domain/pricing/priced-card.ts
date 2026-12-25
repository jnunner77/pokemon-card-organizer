import type { DetailsStatus } from '../catalog/details.ts';
import type { Fields } from '../ledger/document.ts';
import type { PriceLink } from './links.ts';
import type { CardForMatch } from './matching.ts';
import type { PricePreference } from './price-method.ts';
import type { PriceSite } from './products.ts';

// A card as the price update reads it: the fields it looks at, checked when the card was saved.

export interface PriceEntry {
  readonly id?: string | undefined;
  readonly at?: string | undefined;
  readonly type: string;
  readonly amount: number;
  readonly currency: string;
  readonly date?: string | undefined;
  readonly where?: string | undefined;
  readonly note?: string | undefined;
  readonly auto?: boolean | null | undefined;
  readonly usd?: number | null | undefined;
  /** Each source's US-dollar price that day; `usd` is the highest. */
  readonly quotes?: Partial<Record<PriceSite, number>> | null | undefined;
  /** A graded card's price: the PriceCharting grade it is ("PSA 10", "Grade 9"). */
  readonly grade?: string | null | undefined;
}

export type PricedCard = Fields &
  CardForMatch & {
    readonly status?: string | null | undefined;
    readonly prices?: PriceEntry[] | null | undefined;
    readonly pricing?: PriceLink | null | undefined;
    readonly officialImageId?: string | null | undefined;
    /** The person said the disagreeing prices are right, for these matches (pricing.disagree.sig). */
    readonly pricesDisagreeIgnored?: string | null | undefined;
    readonly checksIgnored?: string | null | undefined;
    readonly grader?: unknown;
    readonly grade?: unknown;
    readonly rarity?: unknown;
    readonly released?: unknown;
    readonly details?: DetailsStatus | null | undefined;
    readonly placeholder?: boolean | null | undefined;
  };

export const isPricedCard = (v: Fields): v is PricedCard => (v['prices'] == null || Array.isArray(v['prices'])) && (v['pricing'] == null || typeof v['pricing'] === 'object');

export const blank = (v: unknown): boolean => v == null || String(v).trim() === '';

export const round2 = (n: number): number => Math.round(n * 100) / 100;

/** A graded card (its grader and grade set): priced at PriceCharting's price for its grade. */
export const isGraded = (c: PricedCard): boolean => !!c.grader && String(c.grader).trim() !== 'Raw' && !blank(c.grade);

/** Whether the card's price is TCGplayer's alone when it has one (pricing.prefer). */
export const preferOf = (c: { readonly pricing?: { readonly prefer?: string | null | undefined } | null | undefined }): PricePreference | null => (c.pricing?.prefer === 'tcgplayer' ? 'tcgplayer' : null);
