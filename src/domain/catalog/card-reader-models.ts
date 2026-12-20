import { err, ok, type Result } from '#shared/result.ts';

// The Claude models an administrator can pick to read scanned cards, with a rough cost for one
// reading. The working, from Anthropic's prices: a photo and the prompt are about 1,600-2,400
// input tokens and the answer a few hundred output tokens, so Haiku costs about $0.0003,
// Sonnet $0.006-0.01, Opus $0.012-0.02 and Fable $0.03-0.05. These are estimates, shown as "about".
export const CARD_READER_MODELS = [
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', usdPerReading: 0.0005 },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', usdPerReading: 0.01 },
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', usdPerReading: 0.02 },
  { id: 'claude-fable-5-2', name: 'Claude Fable 5.2', usdPerReading: 0.04 },
] as const;

export type CardReaderModel = (typeof CARD_READER_MODELS)[number];
export type CardReaderModelId = CardReaderModel['id'];

export const CARD_READER_MODEL_IDS: readonly CardReaderModelId[] = CARD_READER_MODELS.map((m) => m.id);

export const DEFAULT_CARD_READER_MODEL: CardReaderModelId = 'claude-sonnet-5-5';

export function isCardReaderModel(value: unknown): value is CardReaderModelId {
  return CARD_READER_MODELS.some((m) => m.id === value);
}

/** The model in effect: the one an administrator saved, else the server's default (CARD_READER_MODEL). */
export function cardReaderModelNow(saved: CardReaderModelId | null | undefined, serverDefault: CardReaderModelId): CardReaderModelId {
  return saved ?? serverDefault;
}

/** CARD_READER_MODEL, the server's default until an administrator saves a model: Claude Sonnet 5.5 when unset or empty, else one of the listed ids. */
export function cardReaderModelFrom(text: string | undefined): Result<CardReaderModelId, { readonly code: 'INVALID_CARD_READER_MODEL' }> {
  const t = (text ?? '').trim();
  if (t === '') return ok(DEFAULT_CARD_READER_MODEL);
  return isCardReaderModel(t) ? ok(t) : err({ code: 'INVALID_CARD_READER_MODEL' });
}
