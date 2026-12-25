import type { PriceMethod } from '../admin/settings.ts';
import { weekOf } from './calendar.ts';
import type { PriceBlend, PricePreference } from './price-method.ts';
import { round2 } from './priced-card.ts';
import type { PriceSite } from './products.ts';

// The daily automatic price entries: which old ones are kept, and working one out again.

/**
 * The price log before today's automatic entry is added: today's earlier automatic entry is
 * dropped (it's replaced), automatic entries from `cutoff` on are all kept, and older ones are
 * thinned to the last one of each week. Entries the person logged are always kept.
 */
export function thinAutoPrices<P extends { auto?: boolean | null | undefined; date?: string | null | undefined }>(prices: readonly P[], today: string, cutoff: string): P[] {
  const lastOfWeek = new Map<string, string>();
  for (const p of prices) {
    if (!p.auto || !p.date || p.date >= cutoff) continue;
    const w = weekOf(p.date);
    if (p.date > (lastOfWeek.get(w) ?? '')) lastOfWeek.set(w, p.date);
  }
  const kept = new Set<string>();
  return prices.filter((p) => {
    if (!p.auto) return true;
    if (!p.date || p.date === today) return false;
    if (p.date >= cutoff) return true;
    // one entry per week, even if two share that week's last date
    if (lastOfWeek.get(weekOf(p.date)) !== p.date || kept.has(p.date)) return false;
    kept.add(p.date);
    return true;
  });
}

/**
 * An automatic daily price worked out again from `quotes` by `method`, at that day's own rate (its
 * CAD amount over its US$ price), with a note saying so; null when no source is left or the entry
 * has no US$ price to take the rate from.
 */
export function repriced<E extends { amount: number; usd?: number | null | undefined; where?: string | undefined; quotes?: Partial<Record<PriceSite, number>> | null | undefined; note?: string | undefined }>(
  blend: PriceBlend,
  e: E,
  quotes: Partial<Record<PriceSite, number>>,
  method: PriceMethod,
  why: string,
  prefer: PricePreference | null = null,
): E | null {
  const rate = Number(e.usd) > 0 ? e.amount / Number(e.usd) : null;
  const p = blend.price(quotes, method, prefer);
  if (!p || !rate) return null;
  return { ...e, quotes, usd: p.usd, where: p.where, amount: round2(p.usd * rate), note: `Daily update · ${p.summary} at ${rate.toFixed(4)} (${why})` };
}
