import { checkAnthropicKeyFormat } from '#domain/admin/anthropic-key.ts';
import type { TokenState } from '#domain/admin/pricecharting-token.ts';
import type { InvalidSetting } from '#domain/admin/settings.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CardReaderDeps, CardReaderUnavailable, KeyCheckFailed, KeyRefused } from './card-reader-access.ts';

/** Save the Anthropic API key, once Anthropic has accepted it. */
export class SaveAnthropicKey {
  readonly #deps: CardReaderDeps;

  constructor(deps: CardReaderDeps) {
    this.#deps = deps;
  }

  async execute(input: { readonly actor: string; readonly body: unknown }): Promise<Result<{ readonly key: TokenState }, CardReaderUnavailable | InvalidSetting | KeyRefused | KeyCheckFailed>> {
    const reader = this.#deps.cardReader;
    if (!reader) return err({ code: 'CARD_READER_UNAVAILABLE' });
    const key = checkAnthropicKeyFormat(input.body);
    if (!key.ok) return key;
    // One free call to Anthropic with it first: a key it doesn't know isn't saved.
    const checked = await reader.account.check(key.value);
    if (checked.outcome === 'refused') return err({ code: 'KEY_REFUSED' });
    if (checked.outcome === 'failed') return err({ code: 'KEY_CHECK_FAILED', message: checked.message });
    reader.key.write(key.value);
    this.#deps.log.info('admin', `${input.actor} saved the Anthropic API key`);
    return ok({ key: reader.key.info() });
  }
}
