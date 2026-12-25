import type { LookupHit } from '#domain/catalog/any-card.ts';
import { japaneseHit, searchJapanese } from '#domain/catalog/japanese.ts';
import { setChoices } from '#domain/catalog/master-sets.ts';
import { japaneseGroupIds, scopedHits, scopeSetIds } from '#domain/catalog/set-scope.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CatalogDeps } from './deps.ts';
import { type CardDatabaseUnavailable, type JapaneseUnavailable, notReady, unavailable } from './errors.ts';

/**
 * Cards matching a query in the chosen sets (and their sub-sets) only. A set id that isn't known,
 * or is the other language's, finds nothing: the search never widens to every set.
 */
export class SearchCardsInSets {
  readonly #deps: Pick<CatalogDeps, 'database' | 'japanese'>;

  constructor(deps: Pick<CatalogDeps, 'database' | 'japanese'>) {
    this.#deps = deps;
  }

  async execute(input: { readonly query: string; readonly language: 'en' | 'ja'; readonly sets: readonly string[] }): Promise<Result<{ readonly hits: readonly LookupHit[]; readonly more: boolean }, CardDatabaseUnavailable | JapaneseUnavailable>> {
    if (input.language === 'ja') {
      const japanese = this.#deps.japanese;
      if (!japanese) return err({ code: 'JAPANESE_LOOKUPS_OFF' });
      const waiting = notReady(japanese.catalog);
      if (waiting) return err(waiting);
      const found = searchJapanese(japanese.catalog.entriesIn(japaneseGroupIds(input.sets)), input.query, japanese.catalog.codes());
      return ok({ hits: (found?.entries ?? []).map(japaneseHit), more: found?.more ?? false });
    }
    const db = this.#deps.database;
    try {
      const [sets, pocket] = await Promise.all([db.sets(), db.pocketSets()]);
      const found = await Promise.all(scopeSetIds(input.sets, setChoices(sets, pocket)).map((id) => db.set(id)));
      return ok(scopedHits(found, input.query, sets));
    } catch (error) {
      return err(unavailable(error));
    }
  }
}
