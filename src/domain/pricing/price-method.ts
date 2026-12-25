import type { PriceMethod, PriceMethodName } from '../admin/settings.ts';
import type { PRICE_PREFERENCES } from '../cards/card-fields.ts';

// How a card's daily price is worked out from its sources. The working itself is public/blend.js,
// one script run by the page and the server, so they always agree.

/** Each source's US-dollar price that day. */
export type PriceQuotes = Readonly<Partial<Record<string, number | null>>>;
export type PricePreference = (typeof PRICE_PREFERENCES)[number];

export interface BlendResult {
  readonly usd: number;
  /** The source's name, or "Blend" when more than one counted. */
  readonly where: string;
  readonly used: Readonly<Partial<Record<string, number>>>;
  readonly out: readonly string[];
  readonly anchor: string;
  /** The working, for the price's note. */
  readonly summary: string;
}

export interface PriceBlend {
  price(quotes: PriceQuotes, method?: Partial<PriceMethod> | null, prefer?: PricePreference | null): BlendResult | null;
  settings(saved?: Partial<PriceMethod> | null): PriceMethod;
  /** Each method in words. */
  readonly names: Readonly<Record<PriceMethodName, string>>;
}
