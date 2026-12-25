import type { AdminSettingsStore, TokenVault } from '../admin/ports.ts';
import { type CardReaderModelId, cardReaderModelNow } from '#domain/catalog/card-reader-models.ts';
import { type CardReading, cardReadingFrom, checkCardPhoto, type NotAJpeg, type NotRead } from '#domain/catalog/card-reading.ts';
import { type DailyLimitReached, dailyLimitNow, spendRead } from '#domain/catalog/photo-reads.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { ActivityLog, Clock } from '../ports.ts';
import { messageOf } from './errors.ts';
import { type CardPhotoReader, type PhotoReadCounter, SourceUnavailable } from './ports.ts';

/** No Anthropic API key is saved: reading with Claude isn't set up. */
export type ReaderOff = { readonly code: 'READER_OFF' };
/** Anthropic refused the saved key. */
export type ReaderKeyRefused = { readonly code: 'READER_KEY_REFUSED' };
/** Anthropic didn't answer, or answered with an error. */
export type ReaderUnavailable = { readonly code: 'READER_UNAVAILABLE'; readonly message: string };

export type ReadCardPhotoError = ReaderOff | NotAJpeg | DailyLimitReached | NotRead | ReaderKeyRefused | ReaderUnavailable;

export interface ReadCardPhotoDeps {
  readonly key: TokenVault;
  readonly reader: CardPhotoReader;
  readonly counter: PhotoReadCounter;
  readonly clock: Clock;
  readonly log: ActivityLog;
  readonly settings: Pick<AdminSettingsStore, 'get'>;
  /** CARD_READER_DAILY_LIMIT: the limit until an administrator saves one. */
  readonly defaultLimit: number;
  /** CARD_READER_MODEL: the model until an administrator saves one. */
  readonly defaultModel: CardReaderModelId;
}

/**
 * Find a card → Scan: read a card's photo with Claude. The day's budget is
 * spent before Claude is asked, so a call that fails or runs at the same time still counts. The
 * photo is never kept or logged, and nor is the key.
 */
export class ReadCardPhoto {
  readonly #deps: ReadCardPhotoDeps;

  constructor(deps: ReadCardPhotoDeps) {
    this.#deps = deps;
  }

  async execute(input: { readonly actor: string; readonly bytes: Uint8Array }): Promise<Result<{ readonly reading: CardReading; readonly readsLeft: number }, ReadCardPhotoError>> {
    const d = this.#deps;
    const key = d.key.read();
    if (key === null) return err({ code: 'READER_OFF' });
    const photo = checkCardPhoto(input.bytes);
    if (!photo.ok) return photo;
    const limit = dailyLimitNow(d.settings.get().cardReaderDailyLimit, d.defaultLimit);
    const model = cardReaderModelNow(d.settings.get().cardReaderModel, d.defaultModel);
    const spent = spendRead(d.counter.load(), d.clock.now(), limit);
    if (!spent.ok) return spent;
    d.counter.save(spent.value);
    let answer;
    try {
      answer = await d.reader.read(photo.value, key, model);
    } catch (error) {
      if (!(error instanceof SourceUnavailable)) throw error;
      if (error.status === 401 || error.status === 403) {
        d.log.warn('Anthropic refused the binder’s API key when reading a card photo');
        return err({ code: 'READER_KEY_REFUSED' });
      }
      return err({ code: 'READER_UNAVAILABLE', message: messageOf(error) });
    }
    if (answer.outcome === 'not-read') return err({ code: 'NOT_READ' });
    const reading = cardReadingFrom(answer.raw);
    if (!reading.ok) return reading;
    d.log.info(`${input.actor} read a card photo with Claude (${model}, ${spent.value.reads} of ${limit} today)`);
    return ok({ reading: reading.value, readsLeft: limit - spent.value.reads });
  }
}
