import { type LookupHit, printingsOf, type SearchPlan, type SearchTry, searchHits, searchPlan } from '#domain/catalog/any-card.ts';
import { japaneseHit, searchJapanese } from '#domain/catalog/japanese.ts';
import { codeHits, codeSets, type SetCodeQuery, setCodeQuery, withCodeHits } from '#domain/catalog/set-code-search.ts';
import type { TcgdexBrief, TcgdexSetBrief } from '#domain/catalog/tcgdex.ts';
import { err, ok, type Result } from '#shared/result.ts';
import type { CatalogDeps } from './deps.ts';
import { type CardDatabaseUnavailable, type JapaneseUnavailable, notReady, unavailable } from './errors.ts';
import { readAnyCard } from './read-any-card.ts';

type Deps = Pick<CatalogDeps, 'database' | 'japanese' | 'tcgplayer' | 'clock' | 'anyCardPricing'>;

/**
 * Find a card → Any card: cards in the card database matching a query, best first, whether or not
 * they're in the ledger. Each of the query's searches is tried in turn until one finds cards.
 */
export class SearchAnyCard {
  /** How long TCGplayer's set list is left before a search asks for it again. */
  static readonly warmEveryMs = 10 * 60_000;
  #warmedAt = -Infinity;
  /** The cards whose TCGplayer side was fetched ahead, and when. */
  readonly #warmedCards = new Map<string, number>();
  readonly #warming = new Set<Promise<void>>();
  readonly #deps: Deps;

  constructor(deps: Deps) {
    this.#deps = deps;
  }

  async execute(input: { readonly query: string; readonly language: 'en' | 'ja' }): Promise<Result<{ readonly hits: readonly LookupHit[]; readonly more: boolean }, CardDatabaseUnavailable | JapaneseUnavailable>> {
    if (input.language === 'ja') {
      const japanese = this.#deps.japanese;
      if (!japanese) return err({ code: 'JAPANESE_LOOKUPS_OFF' });
      // Searched in memory, never waiting for the index's refresh; a partly built index is searched too.
      const waiting = notReady(japanese.catalog);
      if (waiting) return err(waiting);
      const found = searchJapanese(japanese.catalog.entries(), input.query, japanese.catalog.codes());
      return ok({ hits: (found?.entries ?? []).map(japaneseHit), more: found?.more ?? false });
    }
    const plan = searchPlan(input.query);
    const codeQuery = setCodeQuery(input.query);
    if (!plan && !codeQuery) return ok({ hits: [], more: false });
    const db = this.#deps.database;
    try {
      const ask = (t: SearchTry) => (t.by === 'name' ? db.cardsNamed(t.value) : db.cardsNumbered(t.value));
      // The first search and the set codes' lookups go out alongside the set lists rather than after them.
      const first = plan?.tries[0];
      const [sets, pocket, firstList, answers] = await Promise.all([
        db.sets(),
        db.pocketSets(),
        first ? ask(first) : Promise.resolve([]),
        Promise.all((codeQuery?.codes ?? []).map((c) => db.setsWithCode(c).catch(() => []))),
      ]);
      const [normal, code] = await Promise.all([plan ? this.#byName(plan, sets, pocket, firstList) : Promise.resolve(null), codeQuery ? this.#byCode(codeQuery, answers, sets, pocket) : Promise.resolve(null)]);
      const merged = withCodeHits(code?.found ?? null, normal, code?.used ?? []);
      const top = merged.hits[0];
      if (top) {
        this.#warm();
        this.#warmTop(top.id);
      }
      return ok(merged);
    } catch (error) {
      return err(unavailable(error));
    }
  }

  /** The cards the query's name searches find, each tried in turn until one finds cards; null when none does. Errors reach the caller. */
  async #byName(plan: SearchPlan, sets: readonly TcgdexSetBrief[], pocket: ReadonlySet<string>, firstList: readonly TcgdexBrief[]): Promise<{ readonly hits: LookupHit[]; readonly more: boolean } | null> {
    const db = this.#deps.database;
    const ask = (t: SearchTry) => (t.by === 'name' ? db.cardsNamed(t.value) : db.cardsNumbered(t.value));
    for (const [i, t] of plan.tries.entries()) {
      const list = i === 0 ? firstList : await ask(t);
      const found = searchHits(list, t, plan.numbers, sets, pocket);
      if (found) return found;
    }
    return null;
  }

  /** The cards the query's set codes and set ids pick; null when it picks none or the card database fails (the name search answers alone). */
  async #byCode(q: SetCodeQuery, answers: readonly (readonly TcgdexSetBrief[])[], sets: readonly TcgdexSetBrief[], pocket: ReadonlySet<string>): Promise<{ readonly found: { readonly hits: LookupHit[]; readonly more: boolean }; readonly used: readonly string[] } | null> {
    try {
      const picked = codeSets(q, answers, sets, pocket);
      if (!picked) return null;
      const found = await Promise.all(picked.setIds.map((id) => this.#deps.database.set(id)));
      return { found: codeHits(found, picked.numbers, picked.words, sets), used: picked.used };
    } catch {
      return null;
    }
  }

  /**
   * Asks TCGplayer's catalog for its set list in the background, so the first card looked at each
   * day doesn't wait for it. Set files are fetched ahead only for the top result (#warmTop), not
   * for every result: that would be a TCGdex request per result and tcgcsv.com downloads for cards
   * nobody opens.
   */
  #warm(): void {
    const tcgplayer = this.#deps.tcgplayer;
    if (!tcgplayer) return;
    const now = this.#deps.clock.now().getTime();
    if (now - this.#warmedAt < SearchAnyCard.warmEveryMs) return;
    this.#warmedAt = now;
    void tcgplayer.groupList().catch(() => undefined);
  }

  /**
   * Fetches the top result's card and, for a printing TCGdex has no TCGplayer price for, its
   * TCGplayer set in the background, since it's the one most likely opened next. Never awaited by
   * a search and never failing it; a card is left alone for warmEveryMs after it was started, and
   * forgotten at once when it fails.
   */
  #warmTop(id: string): void {
    const now = this.#deps.clock.now().getTime();
    for (const [key, at] of this.#warmedCards) if (now - at >= SearchAnyCard.warmEveryMs) this.#warmedCards.delete(key);
    if (this.#warmedCards.has(id)) return;
    this.#warmedCards.set(id, now);
    if (this.#warmedCards.size > 100) {
      const oldest = this.#warmedCards.keys().next();
      if (!oldest.done) this.#warmedCards.delete(oldest.value);
    }
    const work = (async () => {
      const r = await readAnyCard(this.#deps.database, id);
      await this.#deps.anyCardPricing.warm({ card: r.td, setCode: r.setCode, total: r.total, parentSet: r.parentSet, printings: printingsOf(r.td) });
    })()
      .catch(() => void this.#warmedCards.delete(id))
      .finally(() => this.#warming.delete(work));
    this.#warming.add(work);
  }

  /** Resolves when the cards being fetched ahead are done (for tests). */
  idle(): Promise<void> {
    return Promise.all([...this.#warming]).then(() => undefined);
  }
}
