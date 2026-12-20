import { readsOn, dayOf } from '#domain/catalog/photo-reads.ts';
import type { TokenState } from '#domain/admin/pricecharting-token.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CardReaderDeps, CardReaderUnavailable } from './card-reader-access.ts';

export interface CardReaderSettings {
  /** Whether the Anthropic API key is saved and when (never the key). */
  readonly key: TokenState;
  readonly model: string;
  readonly today: { readonly reads: number; readonly limit: number };
}

/** Administration → Scan: whether the key is saved, the model in use, and today's readings out of the daily limit. */
export class ReadCardReaderSettings {
  readonly #deps: CardReaderDeps;

  constructor(deps: CardReaderDeps) {
    this.#deps = deps;
  }

  execute(): Result<CardReaderSettings, CardReaderUnavailable> {
    const reader = this.#deps.cardReader;
    if (!reader) return err({ code: 'CARD_READER_UNAVAILABLE' });
    const reads = readsOn(reader.counter.load(), dayOf(this.#deps.clock.now()));
    return ok({ key: reader.key.info(), model: reader.model, today: { reads, limit: reader.dailyLimit } });
  }
}
