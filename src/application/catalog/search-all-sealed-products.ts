import { type SealedProductInSet, searchAllSealed } from '#domain/catalog/sealed-products.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CatalogDeps } from './deps.ts';
import type { SealedSearchOff } from './errors.ts';

export interface SearchAllSealedProductsInput {
  readonly language: 'en' | 'ja';
  /** Words of the product's name or its set's name, in any order. */
  readonly query: string;
}

/**
 * Sealed products in any set, from the index of every set's products (no download here). Until
 * the first build finishes it answers with what the index has so far, and says how far along it is.
 */
export class SearchAllSealedProducts {
  readonly #deps: Pick<CatalogDeps, 'sealedIndexes'>;

  constructor(deps: Pick<CatalogDeps, 'sealedIndexes'>) {
    this.#deps = deps;
  }

  async execute(input: SearchAllSealedProductsInput): Promise<
    Result<{ readonly products: readonly SealedProductInSet[]; readonly more: boolean; readonly indexed: { readonly ready: boolean; readonly done: number; readonly total: number } }, SealedSearchOff>
  > {
    const source = this.#deps.sealedIndexes[input.language];
    if (!source) return err({ code: 'SEALED_SEARCH_OFF' });
    const { index } = source;
    return ok({ ...searchAllSealed(index.all(), input.query), indexed: { ready: index.completedAt !== null, done: index.progress.done, total: index.progress.total } });
  }
}
