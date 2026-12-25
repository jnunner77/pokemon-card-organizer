import { TcgplayerProducts } from '../../../src/application/pricing/tcgplayer-products.ts';
import type { TcgplayerCard, TcgplayerQuote } from '../../../src/domain/pricing/tcgplayer-products.ts';
import { TcgCsvClient } from '../../../src/infrastructure/catalog/tcgcsv.ts';

/** tcgcsv.com's catalog that can also be asked about cards: one object for both the lookups and the price update, as these suites use it. */
export class TcgCsv extends TcgCsvClient {
  quote(card: TcgplayerCard, productId?: string | null): Promise<TcgplayerQuote | null> {
    return new TcgplayerProducts(this).quote(card, productId);
  }
}
