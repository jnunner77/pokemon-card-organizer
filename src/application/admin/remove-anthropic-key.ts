import type { TokenState } from '#domain/admin/pricecharting-token.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CardReaderDeps, CardReaderUnavailable } from './card-reader-access.ts';

/** Remove the Anthropic API key: scanned cards are no longer sent to Claude. */
export class RemoveAnthropicKey {
  readonly #deps: CardReaderDeps;

  constructor(deps: CardReaderDeps) {
    this.#deps = deps;
  }

  execute(input: { readonly actor: string }): Result<{ readonly key: TokenState }, CardReaderUnavailable> {
    const reader = this.#deps.cardReader;
    if (!reader) return err({ code: 'CARD_READER_UNAVAILABLE' });
    reader.key.clear();
    this.#deps.log.info('admin', `${input.actor} removed the Anthropic API key`);
    return ok({ key: reader.key.info() });
  }
}
