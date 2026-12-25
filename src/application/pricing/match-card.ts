import { cardLabel } from '#domain/catalog/details.ts';
import type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';
import { catalogProduct, isLinked, matchedProducts, namesEveryCopyStamp, notOnPriceCharting, plainProductLinked, type PricePair, productOf, tcgplayerProduct, UNLINKED, wrongPrinting } from '#domain/pricing/links.ts';
import { type CardForMatch, chooseMatch, type MatchResult, searchQuery } from '#domain/pricing/matching.ts';
import { oldAddress, type PcProduct } from '#domain/pricing/pricecharting.ts';
import type { PricedCard } from '#domain/pricing/priced-card.ts';
import { type Candidate, otherSite, type PriceSite, SITE_NAME } from '#domain/pricing/products.ts';
import type { TcgplayerQuote } from '#domain/pricing/tcgplayer-products.ts';
import { messageOf } from '../catalog/errors.ts';
import { cardNow, changePricedCard, patchLink } from './change-priced-card.ts';
import { SiteOut } from './errors.ts';
import type { PriceSources } from './price-sources.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

// Which products on the price sites a card is: finding them, and dropping links to another.

/** How long before the other site is searched again for a card it had no certain match for. */
const PAIR_RETRY_MS = 7 * 86_400_000;

export class CardMatching {
  readonly #deps: PriceUpdateDeps;
  readonly #sources: PriceSources;

  constructor(deps: PriceUpdateDeps, sources: PriceSources) {
    this.#deps = deps;
    this.#sources = sources;
  }

  /**
   * PriceCharting's match for the card: among the price guide's products with its number and name
   * first, and from PriceCharting's search when they don't give a certain one.
   */
  async #matchOnPriceCharting(card: CardForMatch, cat: CatalogQuote | null): Promise<MatchResult> {
    const stamps = cat?.everyCopyStamps ?? [];
    const guide = this.#deps.current.session?.guide;
    const local = guide ? chooseMatch(card, guide.candidates(card), stamps) : null;
    return local?.match ? local : chooseMatch(card, await this.#sources.ask('pricecharting', () => this.#sources.pricecharting().search(searchQuery(card))), stamps);
  }

  /**
   * Find the card's products (except on a site in `skip`): PriceCharting's certain match from its
   * search, and the TCGplayer product the card databases name. The main product is PriceCharting's
   * when there is one; the other is its pair. PriceCharting failing for a moment leaves no pair, so
   * it's looked for again next time.
   */
  async autoMatch(card: CardForMatch, skip: readonly PriceSite[] = [], cat: CatalogQuote | null = null, tcq: TcgplayerQuote | null = null): Promise<{ match: Candidate | null; candidates: Candidate[]; pair?: PricePair | undefined }> {
    const at = this.#deps.clock.now().toISOString();
    const tg = skip.includes('tcgplayer') ? null : (catalogProduct(cat) ?? tcgplayerProduct(tcq));
    let pc: MatchResult | null = null;
    let pcError: unknown = null;
    if (!skip.includes('pricecharting')) {
      try {
        pc = await this.#matchOnPriceCharting(card, cat);
      } catch (err) {
        pcError = err;
      }
    }
    const found = matchedProducts(card, cat, pc, tg, at);
    // Nothing to match it with. PriceCharting didn't answer: try again next time. It has no token:
    // there's nothing to choose from either, until it has one.
    if (!found.match && pcError && !(pcError instanceof SiteOut && !this.#deps.pricecharting?.ready)) throw pcError;
    return found;
  }

  /**
   * Find the card's product on its other site: TCGplayer's is the one the card databases name
   * (TCGdex); PriceCharting's is searched for when it has never been looked for, or wasn't
   * found a week ago (at once, the first time, when it wasn't matched because of a stamp every
   * copy has). A PriceCharting product found for a card matched on TCGplayer becomes its
   * main product (details come from PriceCharting); TCGplayer's becomes the pair.
   */
  async findPair(id: string, cat: CatalogQuote | null = null, tcq: TcgplayerQuote | null = null): Promise<void> {
    const deps = this.#deps;
    const card = cardNow(deps, id);
    if (!card || !isLinked(card.pricing)) return;
    const site = otherSite(card.pricing.source);
    const p = card.pricing.pair;
    if (site === 'tcgplayer') return this.#pairTcgplayer(id, cat, tcq);
    if (this.#sources.siteOut(site)) return;
    const unread = !p?.stampRead && namesEveryCopyStamp(card, cat);
    if (p && p.source === site && (p.off || p.id || (!unread && Date.parse(p.checkedAt ?? '') > deps.clock.now().getTime() - PAIR_RETRY_MS))) return;
    let m: Candidate | null;
    try {
      m = (await this.#matchOnPriceCharting(card, cat)).match;
    } catch (err) {
      deps.log.warn('pricing', `Couldn't search ${SITE_NAME[site]} for ${cardLabel(card)}: ${messageOf(err)}`);
      return; // looked for again next time
    }
    const at = deps.clock.now().toISOString();
    const was = card.pricing.id;
    const found = await changePricedCard(deps, id, (fresh) => {
      if (!fresh || !isLinked(fresh.pricing) || fresh.pricing.id !== was) return { value: false };
      if (!m) return { value: false, patch: { pricing: { ...fresh.pricing, pair: notOnPriceCharting(card, cat, at) } } };
      return { value: true, patch: { pricing: { ...fresh.pricing, ...productOf(m), linkedBy: 'auto', linkedAt: at, pair: { ...productOf(fresh.pricing), checkedAt: at } } } };
    });
    if (found) deps.log.info('pricing', `${cardLabel(card)}: found on PriceCharting, which now gives its details; TCGplayer still gives a price`);
  }

  /** The other site is TCGplayer: its product is the one the card databases name. */
  async #pairTcgplayer(id: string, cat: CatalogQuote | null, tcq: TcgplayerQuote | null): Promise<void> {
    const known = catalogProduct(cat) ?? tcgplayerProduct(tcq);
    const at = this.#deps.clock.now().toISOString();
    const dropped = await changePricedCard<string | null>(this.#deps, id, (card) => {
      if (!card || !isLinked(card.pricing) || card.pricing.source === 'tcgplayer') return { value: null };
      const p = card.pricing.pair;
      // A product the person chose (or turning TCGplayer off) stands; an automatic match gives way to the databases'.
      if (known && !(p && p.source === 'tcgplayer' && (p.off || (p.id && (p.linkedBy === 'user' || p.id === known.id))))) {
        return { value: null, patch: { pricing: { ...card.pricing, pair: { ...productOf(known), linkedBy: 'auto', linkedAt: at, checkedAt: at } } } };
      }
      if (!known && cat && p?.source === 'tcgplayer' && p.id && !p.off && p.linkedBy !== 'user' && card.pricing.catalog?.tcgdexId && card.pricing.catalog.tcgdexId !== cat.tcgdexId) {
        // Matched to another TCGdex card since (a reprint that was taken for its original), which
        // names no TCGplayer product: the automatic one that came with the old match goes too.
        return { value: `${cardLabel(card)}: dropped TCGplayer's ${p.title ?? p.id}, which came with its earlier TCGdex match`, patch: { pricing: { ...card.pricing, pair: null } } };
      }
      return { value: null };
    });
    if (dropped) this.#deps.log.info('pricing', dropped);
  }

  /**
   * A PriceCharting product saved by its page address ("/game/pokemon-151/lapras-131", from before
   * the binder used the API) is moved to its API product id, found by searching for it. Returns the
   * product found (whose prices are then used), 'gone' when it wasn't found (the card is matched
   * again, keeping the person's other choices), or null when there was nothing to move or
   * PriceCharting couldn't be asked (it's tried again next time).
   */
  async fromOldAddress(id: string): Promise<PcProduct | 'gone' | null> {
    const deps = this.#deps;
    const card = cardNow(deps, id);
    const l = card?.pricing;
    if (!card || !l || !deps.pricecharting) return null;
    const mainOld = l.source === 'pricecharting' && !!l.id && !!oldAddress(l.id);
    const pairOld = l.pair?.source === 'pricecharting' && !!l.pair.id && !!oldAddress(l.pair.id);
    const address = mainOld ? l.id : pairOld ? l.pair?.id : null;
    if (!address) return null;
    if (this.#sources.siteOut('pricecharting')) return null;
    let p: PcProduct | null;
    try {
      p = await this.#sources.ask('pricecharting', () => this.#sources.pricecharting().fromAddress(address));
    } catch (err) {
      deps.log.warn('pricing', `${cardLabel(card)}: couldn't find PriceCharting's ${address} in its API: ${messageOf(err)}`);
      return null;
    }
    const fresh = cardNow(deps, id);
    if (!fresh?.pricing) return null;
    const moved = p ? { id: p.id, url: p.url, title: p.title, set: p.set } : null;
    if (mainOld) {
      if (fresh.pricing.id !== address) return null;
      if (moved) await patchLink(deps, id, moved);
      else {
        deps.log.info('pricing', `${cardLabel(fresh)}: PriceCharting's API has no product for ${address}; matching it again`);
        await patchLink(deps, id, UNLINKED, true);
      }
    } else if (fresh.pricing.pair?.id === address) {
      await patchLink(deps, id, { pair: moved ? { ...fresh.pricing.pair, ...moved } : null });
    }
    return p ?? (mainOld ? 'gone' : null);
  }

  /** Drop an automatic link to the product of another printing (wrongPrinting); the card as it then is. */
  async unlinkOtherPrinting(id: string, card: PricedCard): Promise<PricedCard | undefined> {
    const wrong = wrongPrinting(card);
    if (!wrong) return card;
    const { log } = this.#deps;
    if (wrong === 'main') log.info('pricing', `${cardLabel(card)}: was matched to PriceCharting's ${card.pricing?.title}, another variant; matching it again`);
    else log.info('pricing', `${cardLabel(card)}: its PriceCharting match ${card.pricing?.pair?.title} was another variant; looking for its own product instead`);
    await (wrong === 'main' ? patchLink(this.#deps, id, UNLINKED, true) : patchLink(this.#deps, id, { pair: null }));
    return cardNow(this.#deps, id);
  }

  /** Drop a special variant's automatic link to the plain card's product (plainProductLinked); the card as it then is. */
  async unlinkPlainProduct(id: string, card: PricedCard, cat: CatalogQuote | null): Promise<PricedCard | undefined> {
    const wrong = plainProductLinked(card, cat);
    if (!wrong) return card;
    const { log } = this.#deps;
    if (wrong === 'main') log.info('pricing', `${cardLabel(card)}: was matched to the regular card's TCGplayer product; matching its ${card.variant} variant instead`);
    else log.info('pricing', `${cardLabel(card)}: its TCGplayer match was the regular card's product; looking for its ${card.variant} variant instead`);
    await (wrong === 'main' ? patchLink(this.#deps, id, UNLINKED, true) : patchLink(this.#deps, id, { pair: null }));
    return cardNow(this.#deps, id);
  }
}
