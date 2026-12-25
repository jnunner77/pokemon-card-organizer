import { err, ok, type Result } from '#shared/result.ts';
import { choiceProblem, expected, isRecord, numberProblem, unrecognized } from './input.ts';
import type { InvalidSetting } from './settings.ts';

// How the round buttons on a card's Price for guests work, set under Administration → Prices: the
// step to round to (5: prices end in 0 or 5) and whether rounding goes up (the default) or down.

export const ROUNDING_DIRECTIONS = ['up', 'down'] as const;
export type RoundingDirection = (typeof ROUNDING_DIRECTIONS)[number];

export interface PriceRounding {
  /** In CAD, to the cent. */
  readonly increment: number;
  readonly direction: RoundingDirection;
}

export const DEFAULT_PRICE_ROUNDING: PriceRounding = { increment: 5, direction: 'up' };
export const MIN_ROUNDING_INCREMENT = 0.05;
export const MAX_ROUNDING_INCREMENT = 1000;

const invalid = (message: string) => err<InvalidSetting>({ code: 'INVALID_SETTING', message });
const isCents = (n: number): boolean => Math.abs(n * 100 - Math.round(n * 100)) <= 1e-9;

/** A rounding setting as an administrator sent it: an increment from 0.05 to 1000 in whole cents, and up or down. */
export function checkPriceRounding(input: unknown): Result<PriceRounding, InvalidSetting> {
  if (!isRecord(input)) return invalid(expected('object', input));
  const { increment, direction } = input;
  const problem =
    numberProblem(increment, { min: MIN_ROUNDING_INCREMENT, max: MAX_ROUNDING_INCREMENT }) ?? choiceProblem(direction, ROUNDING_DIRECTIONS) ?? unrecognized(input, ['increment', 'direction']);
  if (problem !== null) return invalid(problem);
  const dir = ROUNDING_DIRECTIONS.find((d) => d === direction);
  if (typeof increment !== 'number' || !dir) return invalid('Invalid input');
  if (!isCents(increment)) return invalid('The increment should be an amount to the cent, like 5 or 0.50.');
  return ok({ increment: Math.round(increment * 100) / 100, direction: dir });
}

/** A saved rounding with the default in place of each field that's missing or wrong. */
export function priceRoundingFrom(saved: unknown): PriceRounding {
  const o = isRecord(saved) ? saved : {};
  const n = o['increment'];
  const increment = typeof n === 'number' && Number.isFinite(n) && n >= MIN_ROUNDING_INCREMENT && n <= MAX_ROUNDING_INCREMENT && isCents(n) ? Math.round(n * 100) / 100 : DEFAULT_PRICE_ROUNDING.increment;
  return { increment, direction: ROUNDING_DIRECTIONS.find((d) => d === o['direction']) ?? DEFAULT_PRICE_ROUNDING.direction };
}
