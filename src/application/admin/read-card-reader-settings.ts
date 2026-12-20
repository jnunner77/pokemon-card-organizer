import { CARD_READER_MODELS, type CardReaderModel, type CardReaderModelId, cardReaderModelNow } from '#domain/catalog/card-reader-models.ts';
import { dailyLimitNow, readsOn, dayOf } from '#domain/catalog/photo-reads.ts';
import type { TokenState } from '#domain/admin/pricecharting-token.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CardReaderDeps, CardReaderUnavailable } from './card-reader-access.ts';

export interface CardReaderSettings {
  /** Whether the Anthropic API key is saved and when (never the key). */
  readonly key: TokenState;
  /** The model in use. */
  readonly model: CardReaderModelId;
  /** The model an administrator saved (null: none), the server's default (CARD_READER_MODEL) and the models to choose from. */
  readonly readerModel: { readonly saved: CardReaderModelId | null; readonly serverDefault: CardReaderModelId; readonly choices: readonly CardReaderModel[] };
  /** Today's readings out of the limit in effect. */
  readonly today: { readonly reads: number; readonly limit: number };
  /** The limit an administrator saved (null: none) and the server's default (CARD_READER_DAILY_LIMIT). */
  readonly dailyLimit: { readonly saved: number | null; readonly serverDefault: number };
}

export function cardReaderSettingsOf(deps: CardReaderDeps): Result<CardReaderSettings, CardReaderUnavailable> {
  const reader = deps.cardReader;
  if (!reader) return err({ code: 'CARD_READER_UNAVAILABLE' });
  const saved = deps.settings.get().cardReaderDailyLimit ?? null;
  const savedModel = deps.settings.get().cardReaderModel ?? null;
  const reads = readsOn(reader.counter.load(), dayOf(deps.clock.now()));
  return ok({
    key: reader.key.info(),
    model: cardReaderModelNow(savedModel, reader.defaultModel),
    readerModel: { saved: savedModel, serverDefault: reader.defaultModel, choices: CARD_READER_MODELS },
    today: { reads, limit: dailyLimitNow(saved, reader.defaultLimit) },
    dailyLimit: { saved, serverDefault: reader.defaultLimit },
  });
}

/** Administration → Scan: whether the key is saved, the model in use, today's readings out of the daily limit and where that limit comes from. */
export class ReadCardReaderSettings {
  readonly #deps: CardReaderDeps;

  constructor(deps: CardReaderDeps) {
    this.#deps = deps;
  }

  execute(): Result<CardReaderSettings, CardReaderUnavailable> {
    return cardReaderSettingsOf(this.#deps);
  }
}
