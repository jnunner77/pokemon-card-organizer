/**
 * A card's prices disagree when one is more than 3 times another and they're at least US$5 apart
 * (cheap cards vary a lot in proportion): a sign one of its matches is the wrong card.
 */
export const DISAGREE = { ratio: 3, minUsd: 5 };

export function pricesDisagree(quotes: Readonly<Partial<Record<string, number>>>): boolean {
  const v = Object.values(quotes).filter((x): x is number => typeof x === 'number' && x > 0);
  if (v.length < 2) return false;
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  return hi > lo * DISAGREE.ratio && hi - lo >= DISAGREE.minUsd;
}
