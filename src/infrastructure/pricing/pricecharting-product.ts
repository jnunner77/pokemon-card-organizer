import { releaseDate } from '#domain/pricing/products.ts';
import { GRADES, type PcProduct, pcUrl } from '#domain/pricing/pricecharting.ts';
import { SourceError } from '../http/get.ts';

// One product as PriceCharting's API (and its price guide download) sends it.

/** Pennies (as the API gives prices) to dollars; a missing or zero price is none. */
export const dollars = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) / 100 : null);

/** "Lapras [Reverse Holo] #131" → {title: "Lapras [Reverse Holo]", number: "131"}. */
export function splitName(name: string): { title: string; number: string } {
  const m = name.match(/^(.*?)\s*#\s*([A-Za-z0-9-]+)\s*$/);
  return m ? { title: (m[1] ?? '').trim(), number: m[2] ?? '' } : { title: name.trim(), number: '' };
}

/** One product from /api/product or /api/products. */
export function parseProduct(json: unknown): PcProduct {
  // Raw JSON from PriceCharting, typed at this boundary.
  const p = (json ?? {}) as Record<string, unknown>;
  const id = String(p['id'] ?? '').trim();
  if (!/^\d{1,12}$/.test(id)) throw new SourceError('PriceCharting sent a product without an id');
  const { title, number } = splitName(String(p['product-name'] ?? ''));
  const grades: Record<string, number> = {};
  for (const g of GRADES) {
    const usd = dollars(p[g.key]);
    if (usd != null) grades[g.label] = usd;
  }
  return { source: 'pricecharting', id, url: pcUrl(id), title, set: String(p['console-name'] ?? '').trim(), number, usd: dollars(p['loose-price']), thumb: null, grades, released: releaseDate(p['release-date']) };
}
