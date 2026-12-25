import { SourceUnavailable } from '#application/catalog/ports.ts';
import type { ServerLog } from '#application/logging.ts';
import { NoToken, ProductGone, SourceRefused } from '#application/pricing/errors.ts';
import type { PcUsage, PriceChartingPrices } from '#application/pricing/ports.ts';
import { oldAddress, type PcProduct } from '#domain/pricing/pricecharting.ts';
import { type Fetcher, get, retryWait, SourceError } from '../http/get.ts';
import { quietLogger } from '../logging/logger.ts';
import { csvRows, PriceGuide } from './price-guide.ts';
import { type GuardOptions, PC_RULES, PriceChartingGuard } from './pricecharting-guard.ts';
import { parseProduct } from './pricecharting-product.ts';

// PriceCharting's official Prices API (https://www.pricecharting.com/api-documentation), with the
// owner's subscription token (kept in its own secret file, src/infrastructure/admin/file-secret.ts). Each product has an
// ungraded price (recent eBay sales) and, when the subscription includes them, graded prices.
// Every call waits its turn behind a guard (pricecharting-guard.ts), and a short cache means
// nothing is asked twice in a row. The token goes in the request body, never in an address that
// could be logged. Its terms: the data is for this binder only, and is purged when the
// subscription ends (server/pricing/updater.ts, purgePriceCharting).

export { PC_RULES } from './pricecharting-guard.ts';

const PC = 'https://www.pricecharting.com';

export interface PriceChartingOptions extends GuardOptions {
  /** The saved token, or null (read on every call, so a new one is used at once). */
  readonly token: () => string | null;
  readonly fetcher?: Fetcher | undefined;
  /** How long answers are reused. */
  readonly cacheMs?: number | undefined;
}

const BUSY = [408, 425, 429, 500, 502, 503, 504];

type Answer = Record<string, unknown>;

export class PriceCharting implements PriceChartingPrices {
  readonly #token: () => string | null;
  readonly #fetcher: Fetcher;
  readonly #log: ServerLog;
  readonly #cacheMs: number;
  readonly #guard: PriceChartingGuard;
  readonly #cache = new Map<string, { at: number; body: Answer }>();
  /** Today's price guide download. */
  #guide: { day: string; guide: PriceGuide } | null = null;

  constructor(o: PriceChartingOptions) {
    this.#token = o.token;
    this.#fetcher = o.fetcher ?? fetch;
    this.#log = o.log ?? quietLogger();
    this.#cacheMs = o.cacheMs ?? PC_RULES.cacheMs;
    this.#guard = new PriceChartingGuard(o);
  }

  /** Calls made, for the tests and the logs. */
  get calls(): number {
    return this.#guard.calls;
  }

  /** Whether a token is saved. */
  get ready(): boolean {
    return !!this.#token();
  }

  /** Why PriceCharting isn't being asked right now, or null. */
  out(): string | null {
    return this.#guard.out();
  }

  usageNow(): PcUsage {
    return this.#guard.usageNow(this.#cache.size);
  }

  /** Forget every answer kept (the token was removed, or PriceCharting's data purged). */
  forget(): void {
    this.#cache.clear();
    this.#guide = null;
  }

  /** One API call, unless the same one was answered a moment ago (`cacheable`). */
  #call(path: string, params: Record<string, string>, token = this.#token(), cacheable = true): Promise<Answer> {
    const key = cacheable ? `${path}?${new URLSearchParams(params)}` : '';
    const hit = key ? this.#cache.get(key) : undefined;
    if (hit && this.#guard.now() - hit.at < this.#cacheMs) return Promise.resolve(structuredClone(hit.body));
    return this.#request(path, params, token, key, false) as Promise<Answer>;
  }

  /**
   * One request through the guard (one at a time, each attempt at least gapMs after the last): JSON
   * from the API, or (`csv`) the text of a price guide download. A busy or unreachable PriceCharting
   * is tried again (backoff, its Retry-After, an overall time limit); a 429 pauses every call for a
   * cool-down; failures in a row open the breaker. Answers that won't change (400, 401, 403, 404)
   * aren't tried again.
   */
  #request(path: string, params: Record<string, string>, token: string | null, key: string, csv: boolean): Promise<Answer | string> {
    const guard = this.#guard;
    return guard.inTurn(async () => {
      if (!token) throw new NoToken('PriceCharting has no API token: add it under Administration → Prices.');
      const started = guard.now();
      for (let attempt = 0; ; attempt++) {
        await guard.turn();
        let res: Response;
        try {
          res = await get(
            this.#fetcher,
            PC + path,
            { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams({ t: token, ...params }).toString() },
            // The price guide is a few megabytes that PriceCharting takes half a minute to send.
            { attempts: 1, allow: [400, 401, 403, 404, ...BUSY], ...(csv ? { timeoutMs: 180_000 } : {}) },
          );
        } catch (err) {
          // Unreachable (or timed out): tried again unless that's the last try.
          guard.ended();
          const wait = retryWait(attempt, null);
          if (attempt + 1 < PC_RULES.attempts && guard.now() + wait - started < PC_RULES.deadlineMs) {
            await guard.wait(wait);
            continue;
          }
          throw guard.failed(err instanceof SourceUnavailable ? err : new SourceError(String(err)));
        }
        guard.ended();
        const text = await res.text().catch(() => '');
        if (csv && res.ok && /^id,/.test(text)) {
          guard.succeeded();
          return text;
        }
        let body: Answer | null = null;
        try {
          // Raw JSON from PriceCharting, typed at this boundary.
          body = JSON.parse(text) as Answer;
        } catch {
          // A download's errors are plain text ("Unknown access token").
          body = csv && text.trim() ? { error: text.trim() } : null;
        }
        if (!csv && res.ok && body?.['status'] === 'success') {
          guard.succeeded();
          if (key) {
            this.#cache.set(key, { at: guard.now(), body });
            if (this.#cache.size > 500) {
              const oldest = this.#cache.keys().next();
              if (!oldest.done) this.#cache.delete(oldest.value);
            }
          }
          return structuredClone(body);
        }
        const why = String(body?.['error-message'] ?? body?.['error'] ?? '').slice(0, 200);
        if (res.status === 429) throw guard.tooMany(why, res.headers.get('retry-after'));
        if (BUSY.includes(res.status)) {
          const wait = retryWait(attempt, res.headers.get('retry-after'));
          if (attempt + 1 < PC_RULES.attempts && guard.now() + wait - started < PC_RULES.deadlineMs) {
            await guard.wait(wait);
            continue;
          }
          throw guard.failed(new SourceError(`PriceCharting answered ${res.status}${why ? `: ${why}` : ''}`));
        }
        guard.succeeded();
        if (res.status === 401 || res.status === 403 || /access token/i.test(why)) throw new SourceRefused(/token/i.test(why) ? "PriceCharting didn't accept the API token: check it under Administration → Prices." : `PriceCharting refused the request (${res.status})${why ? `: ${why}` : ''}.`);
        if (res.status === 404 || /no such product/i.test(why)) throw new ProductGone(`PriceCharting has no product ${params['id'] ?? 'like that'} any more.`);
        throw new SourceError(`PriceCharting answered ${res.status}${why ? `: ${why}` : ''}`);
      }
    });
  }

  /** Up to 20 products for a search ("Lapras 131"), best first. */
  async search(q: string): Promise<PcProduct[]> {
    const body = await this.#call('/api/products', { q });
    const list = Array.isArray(body['products']) ? body['products'] : [];
    return list.flatMap((p: unknown) => {
      try {
        return [parseProduct(p)];
      } catch {
        return [];
      }
    });
  }

  /** One product by its id, with all its prices. */
  async product(id: string): Promise<PcProduct> {
    if (!/^\d{1,12}$/.test(id)) throw new SourceError(`Not a PriceCharting product id: ${id}`);
    return parseProduct(await this.#call('/api/product', { id }));
  }

  /** The API product a link saved from PriceCharting's pages named, or null if it can't be found. */
  async fromAddress(address: string): Promise<PcProduct | null> {
    const old = oldAddress(address);
    if (!old) return null;
    const found = (await this.search(old.query)).filter(old.is);
    const [only] = found;
    return found.length === 1 && only ? this.product(only.id) : null;
  }

  /**
   * The subscription's whole Pokémon price guide (every product's id, set, name and prices, and the
   * graded prices and release dates when the subscription has them), downloaded in one call at most
   * once a day: the daily update prices every PriceCharting card from it instead of one call each.
   */
  async priceGuide(): Promise<PriceGuide> {
    const day = this.#guard.day();
    if (this.#guide?.day === day) return this.#guide.guide;
    // Read in one pass: the text is dropped as soon as its rows are in the guide.
    let text: string | null = (await this.#request('/price-guide/download-custom', { category: 'pokemon-cards' }, this.#token(), '', true)) as string;
    const guide = new PriceGuide(csvRows(text));
    text = null;
    if (!guide.size) throw new SourceError("PriceCharting's price guide was empty");
    this.#guide = { day, guide };
    this.#log.info('pricing', `Downloaded PriceCharting's Pokémon price guide: ${guide.size} products`, { products: guide.size });
    return guide;
  }

  /** Whether PriceCharting accepts a token (one call, never from the cache), before it's saved. */
  async check(token: string): Promise<void> {
    await this.#call('/api/products', { q: 'charizard 4 base set' }, token, false);
  }
}
