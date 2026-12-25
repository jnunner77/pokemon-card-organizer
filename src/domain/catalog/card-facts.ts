import type { TcgdexCard } from './tcgdex.ts';

// A card's category (Pokémon, Trainer or Energy), a Pokémon's types and its HP, as TCGdex has them
// (its Japanese catalog uses the same English words). Nobody types these on a card, so they aren't
// blanks to fill: they follow the card's matched TCGdex card and change when the match does.

export interface CardFacts {
  readonly category: string;
  readonly types: readonly string[] | null;
  readonly hp: number | null;
}

/** The facts cleared, for a card whose match they no longer describe. */
export const NO_FACTS = { category: null, types: null, hp: null } as const;

const TYPES: ReadonlySet<string> = new Set(['Colorless', 'Darkness', 'Dragon', 'Fairy', 'Fighting', 'Fire', 'Grass', 'Lightning', 'Metal', 'Psychic', 'Water']);
/** Most types kept (no card has more). */
const MAX_TYPES = 4;

const categoryOf = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  if (/^pok[eé]mon$/i.test(v)) return 'Pokémon';
  return v === 'Trainer' || v === 'Energy' ? v : null;
};

const typesOf = (v: unknown): readonly string[] | null => {
  if (!Array.isArray(v)) return null;
  const known = [...new Set(v.filter((t): t is string => typeof t === 'string' && TYPES.has(t)))].slice(0, MAX_TYPES);
  return known.length ? known : null;
};

const hpOf = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 9999 ? v : null);

/** What a TCGdex card says; null when its category isn't one we know, so the facts aren't known. */
export function factsOf(c: Pick<TcgdexCard, 'category' | 'types' | 'hp'>): CardFacts | null {
  const category = categoryOf(c.category);
  return category ? { category, types: typesOf(c.types), hp: hpOf(c.hp) } : null;
}
