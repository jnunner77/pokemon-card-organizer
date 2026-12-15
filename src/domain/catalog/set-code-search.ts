import { FILLER_WORDS, hitOf, type LookupHit, MAX_HITS, NUMBER, PRINTING_WORDS } from './any-card.ts';
import { cardNumber, words } from './names.ts';
import { isPocketSet, isSubSet, type TcgdexSet, type TcgdexSetBrief } from './tcgdex.ts';

// Finding an English card by the set code and number printed on it ("SCR 141"), or by TCGdex's
// set id ("sv07 141", "SV7 141"), the way Japanese cards are found by their set code. The set is
// picked by the code, the card by its number; the name search runs alongside and the two merge.

/** Most sets (a set and its sub-sets) one code search reads the cards of. */
const MAX_SETS = 6;
/** Most set codes one search asks the card database about. */
const MAX_CODES = 2;
const SET_ID = /^[a-z]{1,6}\d{1,3}(?:\.\d)?[a-z]?$/i;
const CODE = /^[a-z]{2,3}$/i;

/** A query read as possibly naming a set: the words that might be codes, the tokens that might be set ids, and the rest. */
export interface SetCodeQuery {
  /** Possible official set codes, upper-cased ("SCR"): asked of the card database. */
  readonly codes: readonly string[];
  /** Tokens that might be TCGdex set ids ("SV7", "sv07"); they are also in numbers until a set matches them. */
  readonly ids: readonly string[];
  /** Tokens that might be card numbers ("141", "141/142", "SWSH050"). */
  readonly numbers: readonly string[];
  /** The other words, each of which has to be in a card's name or its set's name. */
  readonly words: readonly string[];
}

/** Reads a query for a set code or set id; null when it can't name a set (one word, a code without a number…). */
export function setCodeQuery(query: string): SetCodeQuery | null {
  const tokens = query.trim().split(/\s+/).filter(Boolean).slice(0, 8);
  if (tokens.length < 2) return null;
  const numbers = tokens.filter((t) => NUMBER.test(t) && /\d/.test(t));
  const ids = tokens.filter((t) => SET_ID.test(t));
  const plain = (t: string) => words(t).every((w) => FILLER_WORDS.has(w) || PRINTING_WORDS.has(w));
  const rest = tokens.filter((t) => !numbers.includes(t) && !plain(t));
  const picked = numbers.length ? rest.filter((t) => CODE.test(t)).slice(0, MAX_CODES) : [];
  const codes = picked.map((t) => t.toUpperCase());
  const other = rest.filter((t) => !picked.includes(t));
  if (!codes.length && !ids.length) return null;
  return { codes, ids, numbers, words: other.map((t) => t.toLowerCase()) };
}

/** A set id without leading zeros, so TCGdex's "sv07" and the typed "SV7" are the same: sv07 → sv7, sv03.5 → sv3.5. */
export const setIdKey = (s: string): string => s.toLowerCase().replace(/(^|[^\d.])0+(?=\d)/g, '$1');

/** The sets a query's codes and ids pick, and what is left of it to pick cards by. */
export interface CodeSets {
  readonly setIds: readonly string[];
  readonly numbers: readonly string[];
  readonly words: readonly string[];
  /** The query's tokens that named a set, lower-cased. */
  readonly used: readonly string[];
}

/**
 * The sets the query names: sets with a code the card database knows (answers[i] is for
 * q.codes[i]) and sets whose id is a typed token, each with its sub-sets (Crown Zenith's
 * Galarian Gallery). TCG Pocket's sets are never picked. A code no set has goes back into the
 * words, an id no set has stays a number. Null when no set is picked or nothing is left to pick
 * cards by.
 */
export function codeSets(q: SetCodeQuery, answers: readonly (readonly TcgdexSetBrief[])[], sets: readonly TcgdexSetBrief[], pocketIds: ReadonlySet<string>): CodeSets | null {
  const usable = (s: TcgdexSetBrief) => !isPocketSet(s.id, pocketIds);
  const base: string[] = [];
  const used: string[] = [];
  const restWords = [...q.words];
  for (const [i, code] of q.codes.entries()) {
    const found = (answers[i] ?? []).filter(usable);
    if (found.length) {
      base.push(...found.map((s) => s.id));
      used.push(code.toLowerCase());
    } else restWords.push(code.toLowerCase());
  }
  let numbers = [...q.numbers];
  const known = sets.filter(usable);
  for (const token of q.ids) {
    const hit = known.filter((s) => setIdKey(s.id) === setIdKey(token));
    if (!hit.length) continue;
    base.push(...hit.map((s) => s.id));
    used.push(token.toLowerCase());
    numbers = numbers.filter((n) => n !== token);
  }
  const setIds = [...new Set(base.flatMap((id) => [id, ...known.filter((s) => isSubSet(id, s.id)).map((s) => s.id)]))].slice(0, MAX_SETS);
  if (!setIds.length || (!numbers.length && !restWords.length)) return null;
  return { setIds, numbers, words: restWords, used };
}

/** The cards of the found sets that have the numbers and the words, in the sets' order and then by number. */
export function codeHits(found: readonly TcgdexSet[], numbers: readonly string[], wordsWanted: readonly string[], sets: readonly TcgdexSetBrief[]): { readonly hits: LookupHit[]; readonly more: boolean } {
  const all: LookupHit[] = [];
  for (const set of found) {
    const brief = sets.find((s) => s.id === set.id) ?? set;
    const setWords = words(brief.name);
    const fits = (c: { readonly name: string; readonly localId: string }) => {
      const nameWords = words(c.name);
      const numberFits = (n: string) => {
        const [own, size] = n.split('/');
        if (cardNumber(own) !== cardNumber(c.localId)) return false;
        return !size || !/^\d+$/.test(size) || Number(size) === brief.cardCount?.official;
      };
      return numbers.every(numberFits) && wordsWanted.every((w) => words(w).every((x) => setWords.some((s) => s.startsWith(x)) || nameWords.some((n) => n.startsWith(x))));
    };
    const cards = (set.cards ?? []).filter(fits).sort((a, b) => a.localId.localeCompare(b.localId, undefined, { numeric: true }));
    all.push(...cards.map((c) => hitOf(c, brief)));
  }
  return { hits: all.slice(0, MAX_HITS), more: all.length > MAX_HITS };
}

/**
 * The name search's results and the code search's, merged. The name results come first when one
 * of them uses a word of the query that also named a set as a whole name word or as its number
 * ("mew 25" → Mew cards); otherwise the cards the code picked come first ("SCR 141").
 */
export function withCodeHits(code: { readonly hits: LookupHit[]; readonly more: boolean } | null, normal: { readonly hits: LookupHit[]; readonly more: boolean } | null, used: readonly string[]): { readonly hits: LookupHit[]; readonly more: boolean } {
  if (!code) return normal ?? { hits: [], more: false };
  const named = (normal?.hits ?? []).some((h) => used.some((u) => words(h.name).includes(u) || cardNumber(h.number) === cardNumber(u)));
  const ordered = named ? [...(normal?.hits ?? []), ...code.hits] : [...code.hits, ...(normal?.hits ?? [])];
  const seen = new Set<string>();
  const unique = ordered.filter((h) => !seen.has(h.id) && !!seen.add(h.id));
  return { hits: unique.slice(0, MAX_HITS), more: code.more || (normal?.more ?? false) || unique.length > MAX_HITS };
}
