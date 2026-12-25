import type { PriceMethod } from '../admin/settings.ts';
import type { Fields } from '../ledger/document.ts';
import { repriced } from './daily-entries.ts';
import { pairLinked, type PriceLink, productOf } from './links.ts';
import type { PriceBlend } from './price-method.ts';
import { type PricedCard, preferOf } from './priced-card.ts';

// Taking everything that came from PriceCharting off a card, as its terms ask when the
// subscription ends.

export interface PurgedCard {
  readonly patch: Fields;
  /** Daily price entries changed or removed. */
  readonly prices: number;
  readonly removed: number;
  /** The picture from PriceCharting the card no longer uses. */
  readonly picture: string | null;
}

/**
 * The card without PriceCharting: its products are unlinked (a TCGplayer product becomes the main
 * one), its prices are taken out of the daily entries (an entry it set is re-priced from the other
 * sources that day, or removed when there were none) and its picture goes. Prices people logged
 * themselves stay. Null when there's nothing of PriceCharting's on it.
 */
export function withoutPriceCharting(c: PricedCard, blend: PriceBlend, method: PriceMethod): PurgedCard | null {
  const patch: Record<string, unknown> = {};
  let picture: string | null = null;
  const l = c.pricing;
  if (l) {
    let next: { -readonly [K in keyof PriceLink]: PriceLink[K] } = { ...l };
    if (next.source === 'pricecharting') {
      next = pairLinked(l.pair)
        ? { ...next, ...productOf(l.pair), pair: null }
        : { ...next, source: 'none', id: null, url: null, title: null, set: null, linkedBy: null, linkedAt: null, pair: l.pair?.source === 'tcgplayer' ? l.pair : null };
    }
    if (next.pair?.source === 'pricecharting') next.pair = null;
    if (next.candidates?.some((x) => x.source === 'pricecharting')) next.candidates = next.candidates.filter((x) => x.source !== 'pricecharting');
    if (next.error && /pricecharting/i.test(next.error)) next.error = null;
    if (/pricecharting/i.test(l.imageUrl ?? '') && c.officialImageId) {
      picture = c.officialImageId;
      patch['officialImageId'] = null;
      next.imageUrl = null;
    }
    if (JSON.stringify(next) !== JSON.stringify(l)) patch['pricing'] = next;
  }
  const prices = c.prices ?? [];
  let changed = 0;
  const kept = prices.flatMap((e) => {
    if (!e.auto || (e.quotes?.pricecharting == null && e.where !== 'PriceCharting')) return [e];
    changed++;
    const { pricecharting: _, ...rest } = e.quotes ?? {};
    // Another source's price alone: it stays, without PriceCharting's in its note.
    if (e.where !== 'PriceCharting' && e.where !== 'Blend') return [{ ...e, quotes: rest, note: e.usd != null ? `Daily update · ${e.where ?? 'Market'} US$${Number(e.usd).toFixed(2)} (PriceCharting's price removed)` : undefined }];
    // PriceCharting set this entry, or was part of its blend: worked out again from the day's
    // other prices, at the same rate (a graded price was PriceCharting's alone, so it goes).
    if (e.grade) return [];
    const again = repriced(blend, e, rest, method, "PriceCharting's price removed", preferOf(c));
    return again ? [again] : [];
  });
  if (changed) patch['prices'] = kept;
  if (!Object.keys(patch).length) return null;
  return { patch, prices: changed, removed: prices.length - kept.length, picture };
}
