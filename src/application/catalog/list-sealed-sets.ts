import { type SealedSet, sealedSets } from '#domain/catalog/sealed-products.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CatalogDeps } from './deps.ts';
import { type SealedSearchOff, type TcgplayerUnavailable, tcgplayerUnavailable } from './errors.ts';
import type { TcgplayerCatalog } from './ports.ts';

/** The TCGplayer catalog sealed products are searched in: English, or Japanese (a separate category). */
export const sealedCatalog = (deps: Pick<CatalogDeps, 'tcgplayer' | 'japanese'>, language: 'en' | 'ja'): TcgplayerCatalog | null =>
  language === 'ja' ? (deps.japanese?.tcgplayer ?? null) : deps.tcgplayer;

/** TCGplayer's sets (English or Japanese), newest first, to pick a sealed product's set from. */
export class ListSealedSets {
  readonly #deps: Pick<CatalogDeps, 'tcgplayer' | 'japanese'>;

  constructor(deps: Pick<CatalogDeps, 'tcgplayer' | 'japanese'>) {
    this.#deps = deps;
  }

  async execute(input: { readonly language: 'en' | 'ja' }): Promise<Result<{ readonly sets: readonly SealedSet[] }, SealedSearchOff | TcgplayerUnavailable>> {
    const catalog = sealedCatalog(this.#deps, input.language);
    if (!catalog) return err({ code: 'SEALED_SEARCH_OFF' });
    // A person is asking: try TCGplayer even if a price update found it failing.
    catalog.reset();
    try {
      return ok({ sets: sealedSets(await catalog.groupList()) });
    } catch (error) {
      return err(tcgplayerUnavailable(error));
    }
  }
}
