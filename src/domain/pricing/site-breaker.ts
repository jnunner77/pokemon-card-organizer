import { type PriceSite, SITE_NAME } from './products.ts';

/** During an update: each site's failures in a row, and the sites left alone for the rest of it (with why). */
export class SiteBreaker {
  readonly #breakerAfter: number;
  readonly #streak: Record<PriceSite, number> = { pricecharting: 0, tcgplayer: 0 };
  readonly #tripped = new Map<PriceSite, string>();

  constructor(breakerAfter: number) {
    this.#breakerAfter = breakerAfter;
  }

  /** The site answered, even "no such product": it isn't failing. */
  answered(site: PriceSite): void {
    this.#streak[site] = 0;
  }

  /** The site failed; true when it has just been left alone for failing too often in a row. */
  failed(site: PriceSite): boolean {
    if (this.#tripped.has(site) || ++this.#streak[site] < this.#breakerAfter) return false;
    this.#tripped.set(site, `Skipped: ${SITE_NAME[site]} kept failing during this update. It will be tried again next time.`);
    return true;
  }

  failures(site: PriceSite): number {
    return this.#streak[site];
  }

  /** Leave the site alone for the rest of the update. */
  trip(site: PriceSite, why: string): void {
    this.#tripped.set(site, why);
  }

  why(site: PriceSite): string | null {
    return this.#tripped.get(site) ?? null;
  }

  /** The sites left alone, and why. */
  out(): Partial<Record<PriceSite, string>> {
    return Object.fromEntries(this.#tripped);
  }
}
