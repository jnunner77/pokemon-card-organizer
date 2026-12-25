import { checkCardReaderModel, type InvalidSetting } from '#domain/admin/settings.ts';
import { CARD_READER_MODELS } from '#domain/catalog/card-reader-models.ts';
import { err, type Result } from '#shared/result.ts';
import type { CardReaderDeps, CardReaderUnavailable } from './card-reader-access.ts';
import { type CardReaderSettings, cardReaderSettingsOf } from './read-card-reader-settings.ts';

/** Choose the Claude model that reads scanned cards, or go back to the server's default. It applies to the next scan. */
export class ChangeCardReaderModel {
  readonly #deps: CardReaderDeps;

  constructor(deps: CardReaderDeps) {
    this.#deps = deps;
  }

  execute(input: { readonly actor: string; readonly body: unknown }): Result<CardReaderSettings, CardReaderUnavailable | InvalidSetting> {
    const reader = this.#deps.cardReader;
    if (!reader) return err({ code: 'CARD_READER_UNAVAILABLE' });
    const model = checkCardReaderModel(input.body);
    if (!model.ok) return model;
    this.#deps.settings.set({ cardReaderModel: model.value });
    const name = CARD_READER_MODELS.find((m) => m.id === model.value)?.name;
    this.#deps.log.info(
      'admin',
      model.value === null
        ? `${input.actor} set the model that reads scanned cards back to the server's default (${reader.defaultModel})`
        : `${input.actor} set the model that reads scanned cards to ${name ?? model.value} (${model.value})`,
    );
    return cardReaderSettingsOf(this.#deps);
  }
}
