import { FILLER_WORDS, type LookupHit, MAX_HITS, NUMBER, PRINTING_WORDS } from './any-card.ts';
import type { JapaneseSet } from './japanese.ts';
import { familyOf, type SetChoice } from './master-sets.ts';
import { norm, words } from './names.ts';
import { codeHits, setIdKey } from './set-code-search.ts';
import type { TcgdexSet, TcgdexSetBrief } from './tcgdex.ts';

// Searching only the sets chosen for a scan: which sets can be chosen, what is read in them, and
// the cards a query finds there.

/** Most sets one search is scoped to. */
export const MAX_SCOPE_SETS = 10;

/** A set that can be chosen. */
export interface SetOption {
  readonly id: string;
  readonly name: string;
  /** The set code ("SV2a"), for Japanese sets that have one. */
  readonly code: string | null;
  /** Cards in it, secret rares included; null when not said. */
  readonly total: number | null;
}

/** The sets to read for the chosen ids: each one known, with its sub-sets, once. */
export function scopeSetIds(ids: readonly string[], choices: readonly SetChoice[]): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const set = choices.find((x) => x.id === id);
    if (set) for (const x of familyOf(set, choices)) out.add(x.id);
  }
  return [...out];
}

/** The tokens without those naming this set (its code or id); the last token is always kept, so "MEW" alone still finds Mew. */
function withoutSetName(tokens: readonly string[], set: TcgdexSet): string[] {
  const codes = [set.abbreviation?.official, set.tcgOnline].flatMap((c) => (c ? [c.toLowerCase()] : []));
  const left = [...tokens];
  for (const t of tokens) if (left.length > 1 && (codes.includes(t.toLowerCase()) || setIdKey(t) === setIdKey(set.id))) left.splice(left.indexOf(t), 1);
  return left;
}

/** The cards of the chosen sets that fit a query: the exact name first, then in the sets' order and by number. */
export function scopedHits(found: readonly TcgdexSet[], query: string, sets: readonly TcgdexSetBrief[]): { readonly hits: LookupHit[]; readonly more: boolean } {
  const tokens = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .filter((t) => !words(t).every((w) => FILLER_WORDS.has(w) || PRINTING_WORDS.has(w)));
  if (!tokens.length) return { hits: [], more: false };
  const all: { readonly hit: LookupHit; readonly exact: boolean }[] = [];
  let more = false;
  for (const set of found) {
    const left = withoutSetName(tokens, set);
    const numbers = left.filter((t) => NUMBER.test(t) && /\d/.test(t));
    const wanted = left.filter((t) => !numbers.includes(t)).map((t) => t.toLowerCase());
    const r = codeHits([set], numbers, wanted, sets);
    more ||= r.more;
    const name = norm(wanted.join(' '));
    all.push(...r.hits.map((hit) => ({ hit, exact: norm(hit.name) === name })));
  }
  const sorted = [...all].sort((a, b) => Number(b.exact) - Number(a.exact)).map((x) => x.hit);
  return { hits: sorted.slice(0, MAX_HITS), more: more || sorted.length > MAX_HITS };
}

/** The TCGplayer groups chosen Japanese set ids ("ja-<group>") name; any other id names none. */
export const japaneseGroupIds = (ids: readonly string[]): number[] =>
  ids.flatMap((id) => {
    const m = /^ja-(\d{1,9})$/.exec(id);
    return m ? [Number(m[1])] : [];
  });

/** The Japanese sets that can be chosen, newest first. */
export const japaneseSetOptions = (sets: readonly JapaneseSet[]): SetOption[] =>
  [...sets].sort((a, b) => (b.released ?? '').localeCompare(a.released ?? '')).map((s) => ({ id: `ja-${s.groupId}`, name: s.name, code: s.code, total: null }));
