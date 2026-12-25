import type { PriceMethod } from '../admin/settings.ts';
import { isSealed } from '../cards/sealed.ts';
import { cardLabel, type DetailsStatus } from '../catalog/details.ts';
import type { Fields } from '../ledger/document.ts';
import { repriced } from './daily-entries.ts';
import { catalogMismatch } from './matching.ts';
import type { PriceBlend } from './price-method.ts';
import { type PriceEntry, type PricedCard, preferOf, round2 } from './priced-card.ts';

// Every card's past automatic daily prices worked out again with the current price method.

/** What rebuilding the past daily prices changes (or changed). */
export interface RebuildSummary {
  method: string;
  /** Cards and daily prices that change. */
  cards: number;
  prices: number;
  /** The collection's value (each card held: its latest daily price, CAD) before and after. */
  valueBefore: number;
  valueAfter: number;
  /** The cards whose latest price changes most. */
  biggest: { card: string; before: number; after: number }[];
  /** The copy of the ledger taken first (Administration → Backups), when applied. */
  copy: string | null;
}

const latest = (list: readonly PriceEntry[]) => list.filter((e) => e.auto && e.date).sort((a, b) => ((a.date ?? '') < (b.date ?? '') ? 1 : (a.date ?? '') > (b.date ?? '') ? -1 : 0))[0];

/**
 * Work the daily prices out again from the sources' prices each one kept, at its own day's rate.
 * Graded prices (PriceCharting's for the grade) and entries from before each source's price was kept
 * are left as they are. The summary of what changes, and the cards' patches.
 */
export function rebuiltPrices(cards: readonly { readonly id: string; readonly card: PricedCard }[], blend: PriceBlend, method: PriceMethod): { summary: RebuildSummary; patches: { id: string; patch: Fields }[] } {
  const name = blend.names[method.method];
  const out: RebuildSummary = { method: method.method, cards: 0, prices: 0, valueBefore: 0, valueAfter: 0, biggest: [], copy: null };
  const patches: { id: string; patch: Fields }[] = [];
  for (const { id, card: c } of cards) {
    const prices = c.prices ?? [];
    let changed = 0;
    // The card databases' prices that aren't this card's (another set or printing than its
    // PriceCharting product) are left out of every day, as the daily update does now.
    const l = c.pricing;
    const pcProduct = l && l.source === 'pricecharting' ? l : l?.pair && l.pair.source === 'pricecharting' && !l.pair.off ? l.pair : null;
    const d = c.details as DetailsStatus | null | undefined;
    const mismatch = isSealed(c) ? null : catalogMismatch(c, pcProduct, d?.set, d?.parentSet);
    const next = prices.map((e) => {
      const kept = e.quotes && typeof e.quotes === 'object' ? e.quotes : null;
      if (!e.auto || e.grade || !kept || !Object.values(kept).some((v) => typeof v === 'number' && v > 0)) return e;
      const quotes = mismatch && kept.pricecharting != null ? { pricecharting: kept.pricecharting } : kept;
      const again = repriced(blend, e, quotes, method, `rebuilt: ${name}${mismatch && Object.keys(kept).length > 1 ? `; TCGplayer left out: ${mismatch}` : ''}`, preferOf(c));
      if (!again || Math.abs(again.amount - e.amount) < 0.005) return e;
      changed++;
      return again;
    });
    const counts = c.status !== 'sold' && c.status !== 'traded' && !c.placeholder;
    const [before, after] = [latest(prices), latest(next)];
    if (counts) {
      out.valueBefore += before?.amount ?? 0;
      out.valueAfter += after?.amount ?? 0;
    }
    if (!changed) continue;
    out.cards++;
    out.prices += changed;
    if (before && after && before.amount !== after.amount) out.biggest.push({ card: cardLabel(c), before: before.amount, after: after.amount });
    patches.push({ id, patch: { prices: next } });
  }
  out.valueBefore = round2(out.valueBefore);
  out.valueAfter = round2(out.valueAfter);
  out.biggest = out.biggest.sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before)).slice(0, 8);
  return { summary: out, patches };
}
