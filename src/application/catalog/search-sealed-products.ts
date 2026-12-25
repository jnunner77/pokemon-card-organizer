import { type SealedProduct, type SealedSet, sealedProducts, sealedSet } from '#domain/catalog/sealed-products.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CatalogDeps } from './deps.ts';
import { type SealedSearchOff, type TcgplayerUnavailable, tcgplayerUnavailable } from './errors.ts';
import { sealedCatalog } from './list-sealed-sets.ts';

export interface SearchSealedProductsInput {
  readonly language: 'en' | 'ja';
  /** TCGplayer's id for the set. */
  readonly setId: number;
  /** Words of the product's name, in any order; blank lists them all. */
  readonly query: string;
}

/** A set's sealed products, narrowed by name, with TCGplayer's market price for each. */
export class SearchSealedProducts {
  readonly #deps: Pick<CatalogDeps, 'tcgplayer' | 'japanese'>;

  constructor(deps: Pick<CatalogDeps, 'tcgplayer' | 'japanese'>) {
    this.#deps = deps;
  }

  async execute(input: SearchSealedProductsInput): Promise<
    Result<{ readonly set: SealedSet; readonly products: readonly SealedProduct[]; readonly more: boolean }, SealedSearchOff | TcgplayerUnavailable | { readonly code: 'NO_SUCH_SET' }>
  > {
    const catalog = sealedCatalog(this.#deps, input.language);
    if (!catalog) return err({ code: 'SEALED_SEARCH_OFF' });
    catalog.reset();
    try {
      const group = (await catalog.groupList()).find((g) => g.groupId === input.setId);
      if (!group) return err({ code: 'NO_SUCH_SET' });
      const { products, more } = sealedProducts(await catalog.group(input.setId), input.query);
      return ok({ set: sealedSet(group), products, more });
    } catch (error) {
      return err(tcgplayerUnavailable(error));
    }
  }
}
