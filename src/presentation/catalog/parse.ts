import { MAX_SCOPE_SETS } from '#domain/catalog/set-scope.ts';
import { isRecord } from '../http/parse.ts';

// The card lookup and master set routes' input, read by hand from the query string and body.

/** One value of a query string key, trimmed, at most `max` characters (at least `min`); undefined when absent, null when it isn't one good value. */
function queryText(query: URLSearchParams, key: string, min: number, max: number): string | null | undefined {
  const all = query.getAll(key);
  if (!all.length) return undefined;
  const [only] = all;
  if (all.length > 1 || only === undefined) return null;
  const v = only.trim();
  return v.length >= min && v.length <= max ? v : null;
}

/** The catalog a query asks (lang=en or ja, English by default); null when it says anything else. */
function langQuery(query: URLSearchParams): 'en' | 'ja' | null {
  const lang = queryText(query, 'lang', 2, 2);
  if (lang === undefined) return 'en';
  return lang === 'en' || lang === 'ja' ? lang : null;
}

/** GET /api/cards/lookup?name=&number=&set=&setCode=&lang= */
export function lookupQuery(query: URLSearchParams): { name: string; number: string; set?: string; setCode?: string; language: 'en' | 'ja' } | null {
  const name = queryText(query, 'name', 1, 200);
  const number = queryText(query, 'number', 1, 40);
  const set = queryText(query, 'set', 0, 200);
  const setCode = queryText(query, 'setCode', 0, 40);
  const language = langQuery(query);
  if (!name || !number || set === null || setCode === null || !language) return null;
  return { name, number, language, ...(set !== undefined ? { set } : {}), ...(setCode !== undefined ? { setCode } : {}) };
}

const SET_ID = /^[A-Za-z0-9._-]{1,40}$/;

/** sets=: 1 to MAX_SCOPE_SETS set ids, comma-separated; undefined when absent, null when it isn't that. */
function setsQuery(query: URLSearchParams): string[] | null | undefined {
  const raw = queryText(query, 'sets', 1, MAX_SCOPE_SETS * 41);
  if (typeof raw !== 'string') return raw;
  const ids = raw.split(',');
  return ids.length <= MAX_SCOPE_SETS && ids.every((id) => SET_ID.test(id)) ? ids : null;
}

/** GET /api/lookup/search?q=&lang=&sets= */
export function searchQuery(query: URLSearchParams): { query: string; language: 'en' | 'ja'; sets?: string[] } | null {
  const q = queryText(query, 'q', 1, 120);
  const language = langQuery(query);
  const sets = setsQuery(query);
  if (!q || !language || sets === null) return null;
  return { query: q, language, ...(sets ? { sets } : {}) };
}

/** GET /api/lookup/sets?lang= */
export function cardSetsQuery(query: URLSearchParams): { language: 'en' | 'ja' } | null {
  const language = langQuery(query);
  return language ? { language } : null;
}

/** GET /api/sealed/sets?lang= */
export function sealedSetsQuery(query: URLSearchParams): { language: 'en' | 'ja' } | null {
  const language = langQuery(query);
  return language ? { language } : null;
}

/** GET /api/sealed/products?set=&q=&lang=: the set's TCGplayer id and up to 80 characters of the product's name. */
export function sealedProductsQuery(query: URLSearchParams): { language: 'en' | 'ja'; setId: number; query: string } | null {
  const set = queryText(query, 'set', 1, 10);
  const q = queryText(query, 'q', 0, 80);
  const language = langQuery(query);
  if (!set || !/^\d{1,10}$/.test(set) || q === null || !language) return null;
  const setId = Number(set);
  return setId >= 1 ? { language, setId, query: q ?? '' } : null;
}

/** GET /api/sealed/search?q=&lang=: 2 to 80 characters of the product's name, in any set. */
export function sealedSearchQuery(query: URLSearchParams): { language: 'en' | 'ja'; query: string } | null {
  const q = queryText(query, 'q', 2, 80);
  const language = langQuery(query);
  return q && language ? { language, query: q } : null;
}

/** GET /api/master-sets/preview?set= */
export const setQuery = (query: URLSearchParams): string | null => queryText(query, 'set', 1, 80) ?? null;

const POCKETS: readonly number[] = [4, 9, 12, 16];

export interface MasterSetBody {
  readonly set: string;
  readonly owner: string;
  readonly name: string;
  readonly color: string | null;
  readonly pockets: number;
  readonly extras: boolean;
}

/** POST /api/master-sets: the set, its owner, the binder's name and colour, pockets per page, and whether promo printings come too. */
export function masterSetBody(body: unknown): MasterSetBody | null {
  if (!isRecord(body)) return null;
  const { set, owner, name, color, pockets, extras } = body;
  if (typeof set !== 'string' || typeof owner !== 'string' || typeof name !== 'string') return null;
  const s = set.trim();
  const n = name.trim();
  if (s.length < 1 || s.length > 80 || owner.length > 20 || n.length < 1 || n.length > 40) return null;
  if (color !== undefined && (typeof color !== 'string' || color.length > 40)) return null;
  if (typeof pockets !== 'number' || !POCKETS.includes(pockets)) return null;
  if (extras !== undefined && typeof extras !== 'boolean') return null;
  return { set: s, owner, name: n, color: color ?? null, pockets, extras: extras ?? false };
}
