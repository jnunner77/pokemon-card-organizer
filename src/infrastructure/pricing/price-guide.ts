import type { PriceGuideLookup } from '#application/pricing/ports.ts';
import { norm } from '#domain/catalog/names.ts';
import { isGuideMatch, numberKey, type PcProduct } from '#domain/pricing/pricecharting.ts';
import { parseProduct } from './pricecharting-product.ts';

// PriceCharting's price guide: its whole Pokémon list as one CSV file.

/**
 * A CSV file's rows, by its header's column names (quoted fields with commas and "" in them
 * included), one at a time: the file's rows are never all held as arrays at once.
 */
export function* csvRows(text: string): Generator<Record<string, string>> {
  let head: string[] | null = null;
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let start = 0; // where the unquoted run of the current field began, or -1 while building it in `field`
  const endRow = function* (): Generator<Record<string, string>> {
    if (row.some((f) => f !== '')) {
      if (!head) head = row.map((h) => h.trim());
      else {
        const cols = head;
        const r = row;
        yield Object.fromEntries(cols.map((h, i) => [h, r[i] ?? '']));
      }
    }
    row = [];
  };
  // Closes the field ending before `end`: what was built so far, plus the unquoted run since `start`.
  const take = (end: number) => {
    const f = start >= 0 ? field + text.slice(start, end) : field;
    field = '';
    return f;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        start = i + 1;
      } else field += ch ?? '';
    } else if (ch === '"') {
      field += text.slice(start, i);
      start = -1;
      quoted = true;
    } else if (ch === ',') {
      row.push(take(i));
      start = i + 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(take(i));
      if (ch === '\r' && text[i + 1] === '\n') i++;
      start = i + 1;
      yield* endRow();
    }
  }
  row.push(take(text.length));
  yield* endRow();
}

/** A CSV file's rows, by its header's column names. */
export function parseCsv(text: string): Record<string, string>[] {
  return [...csvRows(text)];
}

/** "$21.08" (a price guide price) → 2108 pennies, as the API gives them; anything else → null. */
const pennies = (v: string) => {
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  return v.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

/** The price guide, by product id and by card number, for pricing and matching without asking the API. */
export class PriceGuide implements PriceGuideLookup {
  private readonly byId = new Map<string, PcProduct>();
  private readonly byNumber = new Map<string, PcProduct[]>();
  constructor(rows: Iterable<Record<string, string>>) {
    for (const row of rows) {
      const p: Record<string, unknown> = {};
      for (const k of Object.keys(row)) p[k] = k.endsWith('-price') ? pennies(row[k] ?? '') : row[k];
      try {
        const product = parseProduct(p);
        this.byId.set(product.id, product);
        const n = numberKey(product.number);
        if (n) {
          const list = this.byNumber.get(n);
          if (list) list.push(product);
          else this.byNumber.set(n, [product]);
        }
      } catch {
        // a row without an id
      }
    }
  }
  get size() {
    return this.byId.size;
  }
  get(id: string): PcProduct | undefined {
    return this.byId.get(id);
  }
  /** Products with the card's number whose name (without its bracket) is the card's name: what a search for it would find. */
  candidates(card: { readonly name?: unknown; readonly number?: unknown }): PcProduct[] {
    const num = numberKey(card.number);
    if (!num || !norm(card.name)) return [];
    return (this.byNumber.get(num) ?? []).filter((p) => isGuideMatch(card, p));
  }
}
