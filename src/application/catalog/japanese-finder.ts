import { factsOf } from '#domain/catalog/card-facts.ts';
import { type DetailsMatch, type DetailsOption, type Filing, filing, filingLabel, type SetHints, suggestions } from '#domain/catalog/details.ts';
import { closeJapaneseNames, type JapaneseEntry, type JapaneseExtras, japaneseMatch, japaneseSetNamed, localOf, lookupJapanese, parseJapaneseMatchId } from '#domain/catalog/japanese.ts';
import { ownNumber } from '#domain/catalog/tcgplayer.ts';
import { JapaneseNotReady } from './errors.ts';
import type { CardFinder } from './finder.ts';
import type { JapaneseCatalog } from './japanese-catalog.ts';
import { type CardDatabase, SourceUnavailable } from './ports.ts';

/** The illustrator and facts TCGdex's Japanese catalog gives a card (its set code and number), or null. */
export async function japaneseExtras(database: CardDatabase, e: JapaneseEntry): Promise<JapaneseExtras | null> {
  if (!e.set.code) return null;
  try {
    const card = await database.card(`${e.set.code}-${localOf(e.card.number)}`);
    return { artist: card.illustrator?.trim() || null, facts: factsOf(card) };
  } catch {
    return null;
  }
}

/**
 * Finding a Japanese card in the Japanese index by its English name and number, narrowed by the
 * set. Answers straight away from memory; before the index's first build is done, lookups throw
 * JapaneseNotReady rather than match from a partial index. The illustrator and facts are TCGdex's.
 */
export class JapaneseCardFinder implements CardFinder {
  readonly #catalog: JapaneseCatalog;
  readonly #database: CardDatabase;

  constructor(catalog: JapaneseCatalog, database: CardDatabase) {
    this.#catalog = catalog;
    this.#database = database;
  }

  async lookup(name: string, number: string, hints: SetHints = {}): Promise<readonly DetailsMatch[]> {
    // Matching (what a lookup records or applies) waits for the first build to finish: a partial
    // index could hold only some of the sets a card number is in. Searching may use a partial one.
    if (this.#catalog.completedAt === null) throw new JapaneseNotReady();
    const found = lookupJapanese(this.#catalog.entries(), name, number, hints);
    const [only] = found;
    if (only && found.length === 1) return [japaneseMatch(only, await japaneseExtras(this.#database, only))];
    return found.map((e) => japaneseMatch(e, null));
  }

  async match(id: string): Promise<DetailsMatch> {
    // A match is recorded on the card, so it waits for the first build like lookup() does. Showing
    // a card (readJapaneseCard) doesn't come through here and may use a partial index.
    if (this.#catalog.completedAt === null) throw new JapaneseNotReady();
    const p = parseJapaneseMatchId(id);
    const e = p ? this.#catalog.entry(p.groupId, p.productId) : null;
    if (!e) throw new SourceUnavailable("That card isn't in TCGplayer's Japanese catalog any more.", 404);
    return japaneseMatch(e, await japaneseExtras(this.#database, e));
  }

  async filing(m: DetailsMatch, filedUnder: unknown): Promise<Filing> {
    const label = filingLabel(m, filedUnder);
    return filing(m, filedUnder, label ? japaneseSetNamed(this.#catalog.sets(), label) : null);
  }

  async suggest(name: string, number: string, hints: SetHints = {}): Promise<DetailsOption[]> {
    const own = ownNumber(number);
    if (!own || !name.trim()) return [];
    return suggestions(closeJapaneseNames(this.#catalog.entries(), name, own).map((e) => japaneseMatch(e, null)), number, hints);
  }
}
