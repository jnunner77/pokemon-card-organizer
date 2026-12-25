import type { CardOutcome, CardPrices } from '#application/pricing/ports.ts';
import type { Fields } from '#domain/ledger/document.ts';
import type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';
import type { PcProduct } from '#domain/pricing/pricecharting.ts';

/** The daily price update in memory, for application tests: what it was asked, and set answers. */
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
