import { setChoices } from '#domain/catalog/master-sets.ts';
import { japaneseSetOptions, type SetOption } from '#domain/catalog/set-scope.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CatalogDeps } from './deps.ts';
import { type CardDatabaseUnavailable, type JapaneseUnavailable, notReady, unavailable } from './errors.ts';

/** The sets a scan can be narrowed to, English (TCGdex) or Japanese, newest first. */
export class ListCardSets {
  readonly #deps: Pick<CatalogDeps, 'database' | 'japanese'>;

  constructor(deps: Pick<CatalogDeps, 'database' | 'japanese'>) {
    this.#deps = deps;
  }

  async execute(input: { readonly language: 'en' | 'ja' }): Promise<Result<{ readonly sets: readonly SetOption[] }, CardDatabaseUnavailable | JapaneseUnavailable>> {
    if (input.language === 'ja') {
      const japanese = this.#deps.japanese;
      if (!japanese) return err({ code: 'JAPANESE_LOOKUPS_OFF' });
      const waiting = notReady(japanese.catalog);
      if (waiting) return err(waiting);
      return ok({ sets: japaneseSetOptions(japanese.catalog.sets()) });
    }
    const db = this.#deps.database;
    try {
      const [sets, pocket] = await Promise.all([db.sets(), db.pocketSets()]);
      return ok({ sets: setChoices(sets, pocket).reverse().map((s) => ({ id: s.id, name: s.name, code: null, total: s.total })) });
    } catch (error) {
      return err(unavailable(error));
    }
  }
}
