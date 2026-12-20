import { err, ok, type Result } from '#shared/result.ts';

// What Claude read off a photo of a card: its name, set code, number and language. Claude's answer
// is checked here, as the card database's names and numbers are: anything that doesn't look like
// what's printed on a card is dropped rather than searched for.

/** What was read from a card; null for what couldn't be (or wasn't a sensible reading). */
export interface CardReading {
  readonly name: string | null;
  readonly setCode: string | null;
  readonly number: string | null;
  readonly language: 'en' | 'ja' | null;
}

/** Nothing usable was read: no name, no set code and no number. */
export type NotRead = { readonly code: 'NOT_READ' };

/** The most a card photo may be: the page sends one JPEG downscaled to 1568 pixels. */
export const MAX_CARD_PHOTO_BYTES = 2 * 1024 * 1024;

const NAME_MAX = 80;
const NUMBER = /^[A-Za-z0-9]{1,8}(\/[A-Za-z0-9]{1,8})?$/;
const SET_CODE = /^[A-Za-z0-9-]{2,8}$/;

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Trimmed text, or null when it's empty or not text. */
function text(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' ? null : t;
}

/** The reading from Claude's JSON answer, with each field kept only if it looks like what it should be. */
export function cardReadingFrom(raw: unknown): Result<CardReading, NotRead> {
  if (!isRecord(raw)) return err({ code: 'NOT_READ' });
  const name = text(raw['name'])?.slice(0, NAME_MAX).trim() || null;
  const spaced = text(raw['number'])?.replace(/\s*\/\s*/g, '/') ?? null;
  const number = spaced !== null && NUMBER.test(spaced) ? spaced : null;
  const code = text(raw['setCode']);
  const setCode = code !== null && SET_CODE.test(code) ? code : null;
  const lang = raw['language'];
  const language = lang === 'en' || lang === 'ja' ? lang : null;
  if (name === null && setCode === null && number === null) return err({ code: 'NOT_READ' });
  return ok({ name, setCode, number, language });
}

export type NotAJpeg = { readonly code: 'NOT_A_JPEG' };

/** The photo's bytes if they are a JPEG (the page always sends one), else NOT_A_JPEG. */
export function checkCardPhoto(bytes: Uint8Array): Result<Uint8Array, NotAJpeg> {
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return jpeg ? ok(bytes) : err({ code: 'NOT_A_JPEG' });
}
