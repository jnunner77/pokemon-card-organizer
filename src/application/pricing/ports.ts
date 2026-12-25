import type { TcgGroupContents } from '#domain/catalog/tcgplayer.ts';
import type { PriceMethod } from '#domain/admin/settings.ts';
import type { Fields } from '#domain/ledger/document.ts';
import type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';
import type { PcProduct } from '#domain/pricing/pricecharting.ts';
import type { CardOutcome } from '#domain/pricing/run.ts';
import type { TcgplayerCard, TcgplayerQuote } from '#domain/pricing/tcgplayer-products.ts';

// What pricing cards needs from outside: PriceCharting, the card database's prices, TCGplayer's
// catalog, the exchange rate, and the daily price update.

export type { CardOutcome };

/** How PriceCharting is being used: shown under Administration → Prices. */
export interface PcUsage {
  day: string;
  calls: number;
  limit: number;
  gapMs: number;
  /** Why it isn't being asked, and until when (a cool-down, the breaker or the budget). */
  pausedUntil: string | null;
  pausedWhy: string | null;
  failuresInARow: number;
  lastCallAt: string | null;
  cached: number;
}

/** PriceCharting's price guide, downloaded once a day. */
export interface PriceGuideLookup {
  get(id: string): PcProduct | undefined;
  /** Products with the card's number and name: what a search for it would find. */
  candidates(card: { readonly name?: unknown; readonly number?: unknown }): PcProduct[];
}

/** PriceCharting's API, with its guard: it rejects with the failures in errors.ts. */
export interface PriceChartingPrices {
  /** Whether a token is saved. */
  readonly ready: boolean;
  /** Why it isn't being asked right now, or null. */
  out(): string | null;
  usageNow(): PcUsage;
  /** Up to 20 products for a search, best first. */
  search(q: string): Promise<PcProduct[]>;
  product(id: string): Promise<PcProduct>;
  /** The API product a link saved from PriceCharting's pages named, or null if it can't be found. */
  fromAddress(address: string): Promise<PcProduct | null>;
  priceGuide(): Promise<PriceGuideLookup>;
}

/** The card database's (TCGdex's) prices for one card. */
export interface CardDatabasePrices {
  /** Start of a price update: ask it again even if it kept failing. */
  reset(): void;
  quote(tcgdexId: string, card: { readonly variant?: unknown; readonly rarity?: unknown }): Promise<CatalogQuote>;
}

/** TCGplayer's own catalog's prices. */
export interface TcgplayerPrices {
  reset(): void;
  group(groupId: number): Promise<TcgGroupContents>;
  /** The card's product (`productId` when already named) and its price; null when it isn't certain. */
  quote(card: TcgplayerCard, productId?: string | null): Promise<TcgplayerQuote | null>;
}

export interface ExchangeRates {
  /** CAD per US dollar, and the day it was published. */
  usdToCad(): Promise<{ readonly rate: number; readonly date: string }>;
}

/** The daily price update (server/pricing/updater.ts until its slice moves, AB#476), as the price links use it. */
export interface CardPrices {
  /** Price one card and fetch its picture now. */
  updateCard(id: string): Promise<CardOutcome>;
  /** A card's price changed: the price watches are checked. */
  pricesChanged(): void;
  searchPriceCharting(q: string): Promise<readonly PcProduct[]>;
  /** The card database's quote for the card as it is; null when it has none. */
  databaseQuote(card: Fields): Promise<CatalogQuote | null>;
}

/** The ledger as it is right now, outside any unit of work (the update reads it between its waits). */
export interface LedgerNow {
  card(id: string): Fields | undefined;
  cards(): readonly { readonly id: string; readonly card: Fields }[];
  /** The ledger's own settings (settings/main), with the saved exchange rate. */
  main(): Fields;
}

/** Cards' official pictures. */
export interface CardPictures {
  has(id: string): boolean;
  /** Download and keep a picture; rejects with SourceUnavailable (or the request's error) when it can't. */
  download(url: string): Promise<{ readonly id: string }>;
  /** Move a picture no card uses to the trash. */
  discard(id: string): void;
}

/** What pricing any card (Find a card → Any card) asks of the price update. */
export interface LookupPrices {
  /** PriceCharting's products for a search, within the share of its daily calls lookups may use. */
  lookupProducts(q: string): Promise<readonly PcProduct[]>;
  lookupTcgplayer(card: TcgplayerCard, productId: string | null): Promise<TcgplayerQuote | null>;
  savedRates(): { readonly usd: number };
  priceMethod(): PriceMethod;
}
