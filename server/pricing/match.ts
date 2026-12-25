import { cardNumber } from '#domain/catalog/names.ts';
import { withoutStamps } from '#domain/catalog/printings.ts';
import { mapRarity } from '#domain/catalog/rarity.ts';
import { printingOf } from './catalog.ts';
import type { Candidate, ProductInfo } from './sources.ts';

// Deciding which product on a price site is the card in the binder. A card is linked
// automatically only when exactly one product in its language (English, or Japanese for a
// Japanese card) has the same number, the same name and the same set (and the same variant, or
// none). Anything less certain is left for the person to pick from a short list, because a wrong
// match quietly gives a wrong value.

export interface CardForMatch {
  name?: string | null;
  set?: string | null;
  setCode?: string | null;
  number?: string | null;
  variant?: string | null;
  /** The card's language; blank or English is English, Japanese is matched to Japanese products. */
  language?: string | null;
}

/**
 * Which catalog a card is priced from: English (or no language), Japanese, or another language,
 * which isn't priced.
 */
export function languageOf(language: unknown): 'english' | 'japanese' | 'other' {
  const l = String(language ?? '').trim();
  if (!l || /^en/i.test(l)) return 'english';
  if (/^(ja|jp|japan)/i.test(l)) return 'japanese';
  return 'other';
}

export const norm = (s: unknown) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]/g, '');

/** "131/128" -> "131", "024" -> "24", "SWSH298" -> "swsh298" (the domain's, src/domain/catalog/names.ts). */
export { cardNumber };

/**
 * Name as the sites write it: "Hisuian Zoroark V Star" and "Hisuian Zoroark VSTAR" are the
 * same card, and "Sleep! (Rocket's Secret Machine)" is listed as "Sleep!".
 */
const nameKey = (s: unknown) =>
  norm(String(s ?? '').replace(/\[[^\]]*\]|\([^)]*\)/g, ''))
    .replace(/vstar$|v star$/, 'vstar')
    .replace(/^basic(\w+)energy$/, '$1energy');

const bracket = (title: string) => (title.match(/\[([^\]]+)\]/)?.[1] ?? '').trim();

/** A bracket that only names a plain printing ("Reverse Holo", "Holo"), which TCGdex prices per card. */
const PLAIN_BRACKET = /^(?:reverse(?:\s*holo(?:foil)?)?|holo(?:foil)?|normal|non[-\s]?holo|unlimited)$/i;

const isReverse = (s: string) => printingOf(s, null).kind === 'reverse';

/**
 * The product is a plain printing other than the card's: a Holo (or plain) card isn't the
 * "[Reverse Holo]" product, a Reverse Holo card is neither "[Holo]" nor the product without a
 * bracket, and a card said to be the non-holo printing isn't "[Holo]". Products of other variants
 * (a stamp, a pattern) are judged by their own words.
 */
export function otherPrinting(variant: unknown, title: unknown): boolean {
  const v = String(variant ?? '').trim();
  const t = String(title ?? '').trim();
  const br = bracket(t);
  // Without its title (a link saved before titles were kept), the product's printing isn't known.
  if (!t || (br && !PLAIN_BRACKET.test(br))) return false;
  const card = printingOf(v, null).kind;
  const product = br ? printingOf(br, null).kind : 'normal';
  if ((card === 'reverse') !== (product === 'reverse')) return true;
  return product === 'holo' && card === 'normal' && PLAIN_BRACKET.test(v);
}

/**
 * The ball a variant or bracket names: "Master Ball" is master, "Poké Ball", "Pokeball", "Pokémon
 * Ball" or a bare "Ball" (PriceCharting's name for the Poké Ball pattern) is poke; null when it names none.
 */
function ballOf(s: string): string | null {
  const t = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const m = t.match(/\b([a-z]*?)\s*-?\s*ball\b/);
  if (!m) return null;
  return !m[1] || m[1] === 'pokemon' ? 'poke' : m[1];
}

/** The card and the product name different balls: a Poké Ball card isn't "[Master Ball]", nor a Master Ball card "[Ball]". */
export function otherBall(variant: unknown, title: unknown): boolean {
  const a = ballOf(String(variant ?? ''));
  const b = ballOf(bracket(String(title ?? '')));
  return !!a && !!b && a !== b;
}

const OTHER_LANGUAGES = /japanese|chinese|korean|thai|indonesian|german|french|italian|spanish|portuguese/i;
const NOT_JAPANESE = /chinese|korean|thai|indonesian|german|french|italian|spanish|portuguese/i;
const JAPANESE = /japanese/i;
const PROMO_CODES = new Set(['mep', 'svp', 'swshp', 'smp', 'xyp', 'bwp', 'pr']);

/** A set name's words, without TCGplayer's prefixes ("SV01: ", "ME: ") or words that say nothing about the set. */
const setWords = (s: unknown) => {
  const words = String(s ?? '')
    .replace(/^[A-Za-z]{1,4}\d*(\.\d+)?:\s*/, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !['pokemon', 'tcg', 'english', 'japanese', 'the'].includes(w));
  // "Scarlet & Violet Base Set" is "Scarlet & Violet", but "Base Set" is a set of its own.
  const rest = words.filter((w) => w !== 'base' && w !== 'set');
  return rest.length ? rest : words;
};
const setKey = (s: unknown) => setWords(s).join('');

/** Edit distance, for telling a typo ("Eelktross", "Venasaur") from a different card. */
function distance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const nearly = (a: string, b: string) => a === b || (a.length >= 5 && distance(a, b) <= (a.length >= 8 ? 2 : 1));

function setMatches(card: CardForMatch, candidateSet: string): number {
  const want = setKey(card.set);
  const got = setKey(candidateSet);
  if (!got) return 0;
  // Black Star promos are numbered with a letter prefix (SWSH298, SVP 85) whatever set they shipped with.
  const isPromo = /promo/i.test(card.set ?? '') || PROMO_CODES.has(norm(card.setCode)) || /^(swsh|svp|sm|xy|bw|hgss|dp|np|mep)\s*\d+$/i.test(String(card.number ?? '').trim());
  if (isPromo) return /promo/i.test(candidateSet) ? 2 : 0;
  if (!want) return 0;
  if (got === want || got === `${want}energy`) return 3;
  if (got.includes(want) || want.includes(got)) return 2;
  // Every word of one name in the other, allowing a typo: "McDonalds 2022" and
  // "McDonald's Promos 2022", "Classic: Venasaur" and "TCG Classic: Venusaur Deck".
  const [a, b] = [setWords(card.set), setWords(candidateSet)];
  const within = (x: string[], y: string[]) => x.every((w) => y.some((v) => nearly(w, v)));
  if (a.length && b.length && (within(a, b) || within(b, a))) return 2;
  return 0;
}

const blank = (v: unknown) => v == null || String(v).trim() === '';

/**
 * What a card takes from the product its price comes from: its empty set, release date and
 * rarity. When the person chose the product and the card is filed under a different set, the
 * product's set wins: they said this product is their card. An automatic match already agrees
 * with the card's set, so it only fills blanks. (TCGdex details come first: they fill blanks before
 * the price update runs.)
 */
export function detailsFromProduct(card: CardForMatch & { released?: unknown; rarity?: unknown }, info: ProductInfo, chosen: boolean): { patch: Record<string, string>; filled: string[] } {
  const patch: Record<string, string> = {};
  if (info.set && (blank(card.set) || (chosen && setMatches(card, info.set) === 0))) patch.set = info.set;
  if (info.released && blank(card.released)) patch.released = info.released;
  const rarity = mapRarity(info.rarity);
  if (rarity && blank(card.rarity)) patch.rarity = rarity;
  return { patch, filled: Object.keys(patch) };
}

/** The card's variant agrees with the product's bracket: "Reverse holo" and "[Reverse Holo]", "Poke Ball" and "[Ball]". */
function variantAgrees(variant: string, title: string): boolean {
  if (otherPrinting(variant, title) || otherBall(variant, title)) return false;
  const v = norm(variant);
  const br = norm(bracket(title));
  return !!v && !!br && (v.includes(br) || br.includes(v) || sharesWord(variant, bracket(title)));
}

/**
 * The variant a product the person chose names in its title ("Rayquaza [Ball]" is "Ball"), for
 * the card's Variant / stamp: when it's blank, or names a different variant. A variant the person
 * typed that agrees with the product stays as they wrote it, and a plain product changes nothing.
 */
export function variantFromProduct(card: CardForMatch, title: string | null | undefined): string | null {
  const br = bracket(String(title ?? ''));
  if (!br || (!blank(card.variant) && variantAgrees(card.variant!, String(title)))) return null;
  return br;
}

export interface MatchResult {
  /** The product to link, when the match is certain. */
  match: Candidate | null;
  /** Plausible products, best first, for the person to choose from. */
  candidates: Candidate[];
}

/**
 * The card's product among `all`. `everyCopy`: the stamps every copy of the card has
 * (everyCopyStamps). Such a stamp doesn't make the card another variant, and PriceCharting lists
 * these cards without naming it ("Victini" in "Pokemon 30th Celebration"), so when no product fits
 * the Variant as written, it's matched without the stamp. A product that names the stamp still wins.
 */
export function chooseMatch(card: CardForMatch, all: Candidate[], everyCopy: readonly string[] = []): MatchResult {
  const written = matchAsWritten(card, all);
  const variant = withoutStamps(card.variant, everyCopy);
  // Two certain products are the person's choice, not a reason to look for a third.
  const { certain, ...result } = written.certain || variant === String(card.variant ?? '') ? written : matchAsWritten({ ...card, variant }, all);
  return result;
}

/** `certain`: how many products were sure to be the card with its Variant as written. */
function matchAsWritten(card: CardForMatch, all: Candidate[]): MatchResult & { certain: number } {
  const num = cardNumber(card.number);
  const name = nameKey(card.name);
  const variant = norm(card.variant);
  // A Japanese card is only matched to PriceCharting's "Pokemon Japanese …" consoles, and any
  // other card never to them.
  const japanese = languageOf(card.language) === 'japanese';
  const plain = !variant || (PLAIN_BRACKET.test(String(card.variant).trim()) && !isReverse(String(card.variant)));
  const scored = all
    .filter((c) => (japanese ? JAPANESE.test(c.set) && !NOT_JAPANESE.test(c.set) && !NOT_JAPANESE.test(c.title) : !OTHER_LANGUAGES.test(c.set) && !OTHER_LANGUAGES.test(c.title)))
    .map((c) => {
      const numOk = !!num && cardNumber(c.number) === num;
      const n = nameKey(c.title);
      const nameScore = n === name || (!!name && nearly(name, n)) ? 2 : name && (n.includes(name) || name.includes(n)) ? 1 : 0;
      const setScore = setMatches(card, c.set);
      // No variant on the card, or one that only names its regular or holo printing ("Holo",
      // "Non-Holo"): the plain product, as PriceCharting lists a holo rare. A variant: a product whose
      // bracket shares a word with it, of the same printing.
      const variantOk = (plain && !bracket(c.title)) || (!!variant && variantAgrees(card.variant!, c.title));
      return { c, numOk, nameScore, setScore, variantOk, score: (numOk ? 8 : 0) + nameScore * 2 + setScore + (variantOk ? 1 : 0) };
    })
    .filter((x) => x.numOk || x.nameScore > 0)
    .sort((a, b) => b.score - a.score);
  const certain = scored.filter((x) => x.numOk && x.nameScore === 2 && x.setScore >= 2 && x.variantOk);
  return { match: certain.length === 1 ? certain[0].c : null, candidates: scored.slice(0, 8).map((x) => x.c), certain: certain.length };
}

/** Words that only say what kind of variant it is: "Pokemon Day Stamp" and "[Prerelease Stamp]" aren't the same one. */
const KIND_WORDS = ['the', 'and', 'pokemon', 'ball', 'stamp', 'stamped', 'pattern', 'holo', 'reverse', 'foil', 'holofoil', 'edition', 'promo', 'card', 'variant', 'version'];

function sharesWord(a: string, b: string) {
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !KIND_WORDS.includes(w)));
  const wb = words(b);
  return [...words(a)].some((w) => wb.has(w));
}

const searchName = (card: CardForMatch) =>
  String(card.name ?? '')
    .replace(/\bV Star\b/i, 'VSTAR')
    .replace(/\bV Max\b/i, 'VMAX')
    .trim();

/**
 * Why the card databases' prices (TCGplayer's, through TCGdex) aren't this card's,
 * judged against its PriceCharting product, which knows every set and variant; null when they are.
 * TCGdex's card must be from the same set as PriceCharting's product (a 30th Celebration reprint
 * isn't Paldea Evolved's card), and a product for a variant beyond the plain printings (a stamp, a
 * Poké Ball pattern) must be the variant the card is priced for.
 */
export function catalogMismatch(card: CardForMatch, pc: { title?: string | null; set?: string | null } | null | undefined, tcgdexSet: string | null | undefined, parentSet?: string | null): string | null {
  if (!pc) return null;
  // A reprint sub-set (30th Classic Collection) agrees through the set it belongs to (30th Celebration).
  const agrees = (s: string | null | undefined) => !!s && (setMatches({ ...card, set: pc.set }, s) >= 2 || setMatches({ ...card, set: s }, pc.set!) >= 2);
  if (pc.set && tcgdexSet && !agrees(tcgdexSet) && !agrees(parentSet)) {
    return `the card database's card is from ${tcgdexSet}, PriceCharting's product from ${pc.set.replace(/^Pokemon\s+/i, '')}`;
  }
  const br = bracket(String(pc.title ?? ''));
  if (br && !PLAIN_BRACKET.test(br) && !variantAgrees(String(card.variant ?? ''), String(pc.title))) {
    return `PriceCharting's product is the ${br} variant, which the card database doesn't price for this card`;
  }
  return null;
}

/** What to type into a site's search box for this card. */
export function searchQuery(card: CardForMatch) {
  return `${searchName(card)} ${cardNumber(card.number)}${languageOf(card.language) === 'japanese' ? ' Japanese' : ''}`.trim();
}
