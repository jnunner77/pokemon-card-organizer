import { checkIdentity } from '#domain/cards/attention.ts';
import { cardLabel } from '#domain/catalog/details.ts';
import { catalogLanguage, japaneseProductOf, matchLanguage } from '#domain/catalog/japanese.ts';
import { norm } from '#domain/catalog/names.ts';
import type { Fields } from '#domain/ledger/document.ts';
import type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';
import { languageOf } from '#domain/pricing/matching.ts';
import type { PcProduct } from '#domain/pricing/pricecharting.ts';
import { blank, isPricedCard, type PricedCard } from '#domain/pricing/priced-card.ts';
import { type PriceSite, SITE_NAME } from '#domain/pricing/products.ts';
import type { TcgplayerCard, TcgplayerQuote } from '#domain/pricing/tcgplayer-products.ts';
import { messageOf } from '../catalog/errors.ts';
import { ProductGone, SiteOut, SourceRefused } from './errors.ts';
import type { PriceChartingPrices, TcgplayerPrices } from './ports.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

// Asking the price sources: which are left alone, and why.

/** Why PriceCharting isn't asked on a server without its API token. */
export const NO_TOKEN = "PriceCharting isn't set up: add its API token under Administration → Prices.";
/** Looking up any card (Find a card → Any card) asks PriceCharting only while the day's calls are under this share of its budget. */
export const LOOKUP_SHARE = 0.75;

export class PriceSources {
  readonly #deps: PriceUpdateDeps;

  constructor(deps: PriceUpdateDeps) {
    this.#deps = deps;
  }

  /** TCGplayer's catalog for a card's language (other languages aren't priced). */
  tcgplayerCatalog(language: 'english' | 'japanese' | 'other'): TcgplayerPrices | null {
    return language === 'english' ? this.#deps.tcgcsv : language === 'japanese' ? this.#deps.tcgcsvJapanese : null;
  }

  /** PriceCharting's API, on a server that has it. */
  pricecharting(): PriceChartingPrices {
    const { pricecharting } = this.#deps;
    if (!pricecharting) throw new SiteOut(NO_TOKEN);
    return pricecharting;
  }

  /**
   * Why a site isn't asked right now, or null when it is: PriceCharting without its API token, or
   * a site that refused our requests or kept failing during this update. TCGplayer's prices come
   * from the card databases, so it's never asked itself.
   */
  siteOut(site: PriceSite): string | null {
    const pc = this.#deps.pricecharting;
    if (site === 'pricecharting' && !pc?.ready) return NO_TOKEN;
    // Cooling down after "too many requests", the breaker open, or today's call budget spent.
    const paused = site === 'pricecharting' ? pc?.out() : null;
    if (paused) return `${paused} TCGplayer gives prices meanwhile.`;
    return this.#deps.current.session?.breaker.why(site) ?? null;
  }

  /**
   * Ask a site something, unless it's out (siteOut). During a run, a site that fails
   * `breakerAfter` times in a row isn't asked again until the next one, and one that refuses our
   * requests isn't asked again at all. A site that answered, even "no such product", isn't failing.
   */
  async ask<T>(site: PriceSite, work: () => Promise<T>): Promise<T> {
    const out = this.siteOut(site);
    if (out) throw new SiteOut(out);
    const { current, log } = this.#deps;
    const session = current.session;
    current.step(`asking ${SITE_NAME[site]}`);
    try {
      const result = await work();
      session?.breaker.answered(site);
      return result;
    } catch (err) {
      if (err instanceof SourceRefused) {
        session?.breaker.trip(site, `${err.message} TCGplayer gave prices meanwhile.`);
        log.warn('pricing', `${err.message}${session ? ' Not asking it again during this update.' : ''}`, { source: site });
      } else if (err instanceof ProductGone) session?.breaker.answered(site);
      else if (session?.breaker.failed(site)) log.warn('pricing', `${SITE_NAME[site]} failed ${session.breaker.failures(site)} times in a row; skipping it for the rest of this update`, { source: site });
      throw err;
    }
  }

  /**
   * What TCGplayer's own catalog (tcgcsv.com) says about an English or Japanese card (each in its
   * own catalog), when the card databases left something for it to fill: a TCGplayer price, a
   * picture, or a blank rarity or release date. Null when it isn't certain which product the card
   * is, or tcgcsv.com didn't answer.
   */
  async tcgcsvQuote(card: PricedCard, cat: CatalogQuote | null): Promise<TcgplayerQuote | null> {
    const lang = languageOf(card.language);
    const source = this.tcgplayerCatalog(lang);
    if (!source) return null;
    const l = card.pricing;
    const tcgOff = l?.pair?.source === 'tcgplayer' && !!l.pair.off;
    const own = l?.source === 'tcgplayer' && l.id ? l.id : l?.pair?.source === 'tcgplayer' && l.pair.id && !l.pair.off ? l.pair.id : null;
    const { session } = this.#deps.current;
    const scope = session?.scope ?? 'all';
    const needPrice = scope !== 'pictures' && !tcgOff && !cat?.tcgplayer;
    // TCGdex naming the regular printing's TCGplayer product pictures it (pictureUrls), so
    // TCGplayer's catalog isn't asked just for that.
    const needPicture = scope !== 'prices' && !card.officialImageId && !(cat?.tcgplayerProduct && !cat.special);
    const needDetails = scope === 'all' && (blank(card.rarity) || blank(card.released));
    if (!needPrice && !needPicture && !needDetails) return null;
    const d = card.details;
    try {
      return await source.quote(
        { name: card.name, set: card['set'], setCode: card.setCode, number: card.number, variant: card.variant, rarity: card.rarity, tcgdexSet: cat?.set ?? d?.set ?? null },
        own ?? cat?.tcgplayerProduct ?? (lang === 'japanese' ? japaneseProductOf(d?.id) : null),
      );
    } catch (err) {
      this.#deps.log[session ? 'info' : 'warn']('pricing', `${cardLabel(card)}: tcgcsv.com${lang === 'japanese' ? ' (Japanese)' : ''}: ${messageOf(err)}`);
      return null;
    }
  }

  /** What the card databases say about the card today, or null when it isn't matched to TCGdex (or they didn't answer). */
  async databaseQuote(card: Fields): Promise<CatalogQuote | null> {
    const { catalog, current, log } = this.#deps;
    if (!isPricedCard(card)) return null;
    const d = card.details;
    const tcgdexId = d?.id;
    // A Japanese match (from TCGplayer's Japanese catalog) isn't a TCGdex English card: TCGdex English isn't asked about it.
    if (!catalog || !d || !tcgdexId || matchLanguage(tcgdexId) === 'ja') return null;
    // And a Japanese card that still holds an English match (made before its language was set) isn't priced or pictured from it.
    if (catalogLanguage(card.language) === 'ja') return null;
    // A TCGdex match from another set than the one the card is filed under (flagged in Cards to
    // check) gives no prices or picture until the person files it there, chooses it, or ignores the
    // check: a card that only shares a number would otherwise be priced as this one.
    if (d.filedUnder && norm(card['set']) === norm(d.filedUnder.as) && !d.chosen && card.checksIgnored !== checkIdentity(card)) return null;
    current.step('asking the card database (TCGdex)');
    try {
      return await catalog.quote(tcgdexId, { variant: card.variant, rarity: card.rarity });
    } catch (err) {
      log.warn('pricing', `${cardLabel(card)}: no prices from TCGdex: ${messageOf(err)}`);
      return null;
    }
  }

  /** PriceCharting's products for a search, for the person choosing a card's product. */
  searchPriceCharting(q: string): Promise<PcProduct[]> {
    return this.ask('pricecharting', () => this.pricecharting().search(q));
  }

  /**
   * PriceCharting's products for a search, for a card looked up without being in the ledger (Find
   * a card → Any card). Throws why PriceCharting isn't asked (no token, paused, or the day's calls
   * past LOOKUP_SHARE of its budget, kept for the daily update) or its error. Not counted against a
   * running update's failures.
   */
  async lookupProducts(q: string): Promise<PcProduct[]> {
    const out = this.siteOut('pricecharting');
    if (out) throw new SiteOut(out);
    const pc = this.pricecharting();
    const use = pc.usageNow();
    if (use.calls >= Math.floor(use.limit * LOOKUP_SHARE)) {
      throw new SiteOut(`today's PriceCharting calls (${use.calls} of ${use.limit}) are kept for the daily price update; looking cards up asks it again tomorrow.`);
    }
    return pc.search(q);
  }

  /**
   * TCGplayer's own catalog for a looked-up card's printing the card databases have no TCGplayer
   * price for, as the daily update asks it; null when it isn't found. Throws when tcgcsv.com
   * doesn't answer, so the card view can say so.
   */
  async lookupTcgplayer(card: TcgplayerCard, productId: string | null): Promise<TcgplayerQuote | null> {
    const { tcgcsv } = this.#deps;
    return tcgcsv ? tcgcsv.quote(card, productId) : null;
  }
}
