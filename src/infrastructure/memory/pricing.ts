import { SourceUnavailable } from '#application/catalog/ports.ts';
import { ProductGone } from '#application/pricing/errors.ts';
import type { CardDatabasePrices, CardOutcome, CardPictures, CardPrices, ExchangeRates, LedgerNow, PcUsage, PriceChartingPrices, PriceGuideLookup, TcgplayerPrices } from '#application/pricing/ports.ts';
import type { Fields } from '#domain/ledger/document.ts';
import type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';
import type { PcProduct } from '#domain/pricing/pricecharting.ts';
import type { PriceRunRepository } from '#domain/pricing/repository.ts';
import { PriceRuns } from '#domain/pricing/run.ts';
import type { TcgplayerCard, TcgplayerQuote } from '#domain/pricing/tcgplayer-products.ts';
import type { TcgGroupContents } from '#domain/catalog/tcgplayer.ts';
import type { MemoryLedger } from './ledger.ts';

// The price update's ports in memory, for application tests.

/** The daily price update as the price links use it: what it was asked, and set answers. */
export class MemoryCardPrices implements CardPrices {
  /** Cards priced, in order. */
  readonly updated: string[] = [];
  readonly searched: string[] = [];
  /** How often the price watches were checked. */
  checks = 0;
  outcome: CardOutcome = 'updated';
  products: readonly PcProduct[] = [];
  quote: CatalogQuote | null = null;
  /** Set to fail every question and update with it. */
  failure: Error | null = null;

  async updateCard(id: string): Promise<CardOutcome> {
    if (this.failure) throw this.failure;
    this.updated.push(id);
    return this.outcome;
  }

  pricesChanged(): void {
    this.checks++;
  }

  async searchPriceCharting(q: string): Promise<readonly PcProduct[]> {
    this.searched.push(q);
    if (this.failure) throw this.failure;
    return this.products;
  }

  async databaseQuote(_card: Fields): Promise<CatalogQuote | null> {
    return this.quote;
  }
}

/** The update's saved state, and every state saved, in order. */
export class MemoryPriceRuns implements PriceRunRepository {
  state: Fields = {};
  readonly saves: Fields[] = [];

  load(): PriceRuns {
    return PriceRuns.reconstitute(structuredClone(this.state));
  }

  save(runs: PriceRuns): void {
    this.state = structuredClone(runs.toSnapshot());
    this.saves.push(this.state);
  }
}

/** The in-memory ledger read as it is now. */
export class MemoryLedgerNow implements LedgerNow {
  readonly #ledger: MemoryLedger;

  constructor(ledger: MemoryLedger) {
    this.#ledger = ledger;
  }

  card(id: string): Fields | undefined {
    const fields = this.#ledger.tables.cards.get(id);
    return fields && structuredClone(fields);
  }

  cards(): readonly { readonly id: string; readonly card: Fields }[] {
    return [...this.#ledger.tables.cards].map(([id, card]) => ({ id, card: structuredClone(card) }));
  }

  main(): Fields {
    return structuredClone(this.#ledger.tables.settings.get('main') ?? {});
  }
}

/** Pictures kept by id; each download is a new one, unless its address is in `failing`. */
export class MemoryCardPictures implements CardPictures {
  readonly ids = new Set<string>();
  readonly downloaded: string[] = [];
  readonly discarded: string[] = [];
  /** Why an address can't be downloaded. */
  readonly failing = new Map<string, string>();

  has(id: string): boolean {
    return this.ids.has(id);
  }

  async download(url: string): Promise<{ readonly id: string }> {
    this.downloaded.push(url);
    const why = this.failing.get(url);
    if (why !== undefined) throw new SourceUnavailable(why);
    const id = `picture${this.downloaded.length}`;
    this.ids.add(id);
    return { id };
  }

  discard(id: string): void {
    this.ids.delete(id);
    this.discarded.push(id);
  }
}

/** PriceCharting with set products. `onAsk` runs before each answer, and may hold it. */
export class MemoryPriceChartingPrices implements PriceChartingPrices {
  ready = true;
  paused: string | null = null;
  usage = { calls: 0, limit: 1000 };
  readonly products = new Map<string, PcProduct>();
  /** Every question, in order. */
  readonly asked: string[] = [];
  /** Set to fail every question. */
  failure: Error | null = null;
  onAsk: () => Promise<void> | void = () => {};

  out(): string | null {
    return this.paused;
  }

  usageNow(): PcUsage {
    return { day: '', gapMs: 0, pausedUntil: null, pausedWhy: this.paused, failuresInARow: 0, lastCallAt: null, cached: 0, ...this.usage };
  }

  async search(q: string): Promise<PcProduct[]> {
    await this.#answering(`search ${q}`);
    return [...this.products.values()];
  }

  async product(id: string): Promise<PcProduct> {
    await this.#answering(`product ${id}`);
    const p = this.products.get(id);
    if (!p) throw new ProductGone('No such product');
    return p;
  }

  async fromAddress(address: string): Promise<PcProduct | null> {
    await this.#answering(`address ${address}`);
    return null;
  }

  async priceGuide(): Promise<PriceGuideLookup> {
    await this.#answering('guide');
    return { get: () => undefined, candidates: () => [] };
  }

  async #answering(question: string): Promise<void> {
    this.asked.push(question);
    await this.onAsk();
    if (this.failure) throw this.failure;
  }
}

/** The card database's prices: none unless set. */
export class MemoryDatabasePrices implements CardDatabasePrices {
  quotes = new Map<string, CatalogQuote>();
  resets = 0;

  reset(): void {
    this.resets++;
  }

  async quote(tcgdexId: string): Promise<CatalogQuote> {
    const q = this.quotes.get(tcgdexId);
    if (!q) throw new SourceUnavailable('not recorded');
    return q;
  }
}

/** TCGplayer's catalog: set group contents, and one answer for any card. */
export class MemoryTcgplayerPrices implements TcgplayerPrices {
  readonly groups = new Map<number, TcgGroupContents>();
  answer: TcgplayerQuote | null = null;
  readonly asked: TcgplayerCard[] = [];
  failure: Error | null = null;

  reset(): void {}

  async group(groupId: number): Promise<TcgGroupContents> {
    const g = this.groups.get(groupId);
    if (this.failure || !g) throw this.failure ?? new SourceUnavailable('not recorded');
    return g;
  }

  async quote(card: TcgplayerCard): Promise<TcgplayerQuote | null> {
    this.asked.push(card);
    if (this.failure) throw this.failure;
    return this.answer;
  }
}

export class MemoryExchangeRates implements ExchangeRates {
  rate = 1.4;
  date = '2026-10-02';
  failure: Error | null = null;

  async usdToCad(): Promise<{ readonly rate: number; readonly date: string }> {
    if (this.failure) throw this.failure;
    return { rate: this.rate, date: this.date };
  }
}
