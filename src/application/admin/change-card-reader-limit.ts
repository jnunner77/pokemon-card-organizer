import { checkCardReaderLimit, type InvalidSetting } from '#domain/admin/settings.ts';
import { err, type Result } from '#shared/result.ts';
import type { CardReaderDeps, CardReaderUnavailable } from './card-reader-access.ts';
import { type CardReaderSettings, cardReaderSettingsOf } from './read-card-reader-settings.ts';

/** Set the most readings with Claude a day, or go back to the server's default. It applies to the next scan. */
export class ChangeCardReaderLimit {
  readonly #deps: CardReaderDeps;

  constructor(deps: CardReaderDeps) {
    this.#deps = deps;
  }

  execute(input: { readonly actor: string; readonly body: unknown }): Result<CardReaderSettings, CardReaderUnavailable | InvalidSetting> {
    const reader = this.#deps.cardReader;
    if (!reader) return err({ code: 'CARD_READER_UNAVAILABLE' });
    const limit = checkCardReaderLimit(input.body);
    if (!limit.ok) return limit;
    this.#deps.settings.set({ cardReaderDailyLimit: limit.value });
    this.#deps.log.info(
      'admin',
      limit.value === null
        ? `${input.actor} set the readings with Claude a day back to the server's default (${reader.defaultLimit})`
        : `${input.actor} set the most readings with Claude a day to ${limit.value}`,
    );
    return cardReaderSettingsOf(this.#deps);
  }
}
