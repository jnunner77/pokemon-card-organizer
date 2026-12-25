import { isSealed } from '#domain/cards/sealed.ts';
import { cardLabel } from '#domain/catalog/details.ts';
import { tcgImage } from '#domain/catalog/tcgplayer.ts';
import { keepFrom } from '#domain/pricing/calendar.ts';
import { type Answer, checkedPair, dailyEntry, dayPrice, fromCatalog, pricedPatch } from '#domain/pricing/card-pricing.ts';
import type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';
import { isLinked, keptPair, pairLinked, productOf, UNLINKED } from '#domain/pricing/links.ts';
import { quoteOf, type PcProduct } from '#domain/pricing/pricecharting.ts';
import { pictureUrls } from '#domain/pricing/pictures.ts';
import { isGraded, type PricedCard } from '#domain/pricing/priced-card.ts';
import { type PriceSite, type Quote, SITE_NAME } from '#domain/pricing/products.ts';
import type { CardOutcome } from '#domain/pricing/run.ts';
import type { TcgplayerQuote } from '#domain/pricing/tcgplayer-products.ts';
import { messageOf } from '../catalog/errors.ts';
import { SourceUnavailable } from '../catalog/ports.ts';
import { cardNow, changePricedCard, patchLink } from './change-priced-card.ts';
import { ProductGone } from './errors.ts';
import type { CardMatching } from './match-card.ts';
import type { PictureCard } from './picture-card.ts';
import type { PriceSchedule } from './price-schedule.ts';
import type { PriceSealedItem } from './price-sealed-item.ts';
import type { PriceSources } from './price-sources.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

/** A TCGplayer product the person chose that the card databases don't price (TCGplayer's own pages aren't read). */
const TCG_NOT_PRICED = "TCGplayer's prices come from the TCGdex card database, which doesn't price this TCGplayer product. Choose the product it names, or the card's PriceCharting product, with Change match.";

const isSite = (s: string): s is PriceSite => Object.hasOwn(SITE_NAME, s);

const answer = (r: PromiseSettledResult<Quote | null>): Answer | null => {
  if (r.status === 'rejected') return { ok: false, message: messageOf(r.reason), gone: r.reason instanceof ProductGone };
  return r.value ? { ok: true, quote: r.value } : null;
};

/** The card databases' and TCGplayer's catalog's answers for a card. */
interface Asked {
  readonly cat: CatalogQuote | null;
  readonly tcq: TcgplayerQuote | null;
}

export class PriceCard {
  readonly #deps: PriceUpdateDeps;
  readonly #sources: PriceSources;
  readonly #schedule: PriceSchedule;
  readonly #matching: CardMatching;
  readonly #pictures: PictureCard;
  readonly #sealed: PriceSealedItem;

  constructor(deps: PriceUpdateDeps, sources: PriceSources, schedule: PriceSchedule, matching: CardMatching, pictures: PictureCard, sealed: PriceSealedItem) {
    this.#deps = deps;
    this.#sources = sources;
    this.#schedule = schedule;
    this.#matching = matching;
    this.#pictures = pictures;
    this.#sealed = sealed;
  }

  /**
   * Find the card's products if needed, then log today's price (the highest of its sources) and
   * refresh its image. A card the card databases know (TCGdex) is priced from them even while
   * it has no product on either site.
   */
  async updateCard(id: string, rate?: number, rematched = false): Promise<CardOutcome> {
    const deps = this.#deps;
    let card = cardNow(deps, id);
    if (!card) return 'skipped';
    if (card.pricing?.source === 'off') return 'off';
    if (card.status === 'sold' || card.status === 'traded') return 'skipped';
    if (isSealed(card)) return this.#sealed.execute(id, card, rate);
    const checkedAt = deps.clock.now().toISOString();
    const cat = await this.#sources.databaseQuote(card);
    // TCGplayer's own catalog, for a TCGplayer price, product, picture or details the databases lack.
    const tcq = await this.#sources.tcgcsvQuote(card, cat);
    const catPriced = (!!cat && !!cat.tcgplayer) || tcq?.usd != null;
    // Cards the databases know but no source prices are still pictured, as the daily update did when Cardmarket priced them.
    const pictureUnpriced = !!cat && !cat.unknownVariant && deps.current.session?.scope !== 'prices';
    card = await this.#matching.unlinkPlainProduct(id, card, cat);
    if (card) card = await this.#matching.unlinkOtherPrinting(id, card);
    if (!card) return 'skipped';

    // Without a product yet: find one. If there's none, a card the databases price is still priced.
    let unmatched: CardOutcome | null = null;
    if (!isLinked(card.pricing)) {
      unmatched = await this.#match(id, card, { cat, tcq }, checkedAt);
      card = cardNow(deps, id);
      if (!card) return 'skipped';
      if (unmatched && !catPriced) {
        if (cat) await patchLink(deps, id, { catalog: { tcgdexId: cat.tcgdexId } });
        const now = cardNow(deps, id);
        if (pictureUnpriced && now) await this.#pictures.savePicture(id, now, cat, tcq);
        return unmatched;
      }
    }
    // PriceCharting products saved by their page address, before the binder used PriceCharting's API.
    const moved = await this.#matching.fromOldAddress(id);
    if (moved === 'gone' && !rematched) return this.updateCard(id, rate, true);
    await this.#matching.findPair(id, cat, tcq);
    card = cardNow(deps, id);
    if (!card) return 'skipped';
    const link = isLinked(card.pricing) ? card.pricing : null;
    if (!link && !catPriced) {
      if (pictureUnpriced) await this.#pictures.savePicture(id, card, cat, tcq);
      return unmatched ?? 'skipped';
    }
    const pair = link && pairLinked(link.pair) && link.pair.source !== link.source ? link.pair : null;

    // Both sites at once: the main product gives details too, the pair only its price.
    const quote = this.#quoter(card, { cat, tcq }, moved);
    const [mainQ, pairQ] = await Promise.allSettled([link ? quote(link) : Promise.resolve(null), pair ? quote(pair) : Promise.resolve(null)]);
    // The product is gone (renamed or merged on the site): match the card again, once.
    if (link && mainQ.status === 'rejected' && mainQ.reason instanceof ProductGone && !rematched) {
      deps.log.warn('pricing', `${cardLabel(card)}: ${mainQ.reason.message} Matching it again.`);
      await patchLink(deps, id, UNLINKED, true);
      return this.updateCard(id, rate, true);
    }
    const main = link ? answer(mainQ) : null;
    const other = pair ? answer(pairQ) : null;
    let mainError = main && !main.ok ? main.message : null;
    const withPair = pair && other ? { pair: checkedPair(pair, other, checkedAt) } : {};
    const catalog = cat ? { catalog: { tcgdexId: cat.tcgdexId } } : {};
    const fx = rate ?? (Number(deps.ledger.main()['usdToCad']) || 1.37);
    const pc = deps.pricecharting;
    const pcOut = pc?.ready ? (pc.out() ?? deps.current.session?.breaker.why('pricecharting') ?? null) : null;
    const day = dayPrice(card, { link, pair, main, other, cat, tcq }, { blend: deps.blend, method: this.#schedule.priceMethod(), pcOut, at: checkedAt });
    if ('failed' in day) {
      await patchLink(deps, id, { error: day.failed, checkedAt, ...withPair, ...catalog });
      return 'failed';
    }
    const { best, quotes, disagree } = day;
    if (disagree && best) {
      const said = Object.entries(quotes)
        .map(([s, v]) => `${isSite(s) ? SITE_NAME[s] : s} US$${v.toFixed(2)}`)
        .join(', ');
      deps.log.warn('pricing', `${cardLabel(card)}: its price sources disagree (${said}); logged ${best.where} US$${best.usd.toFixed(2)}. One of its matches may be another printing: see Cards to check.`, { quotes });
    }
    if (!best && unmatched) {
      if (cat) await patchLink(deps, id, { catalog: { tcgdexId: cat.tcgdexId } });
      return unmatched;
    }
    if (!best && mainError && link) {
      await patchLink(deps, id, { error: mainError, checkedAt, ...withPair, ...catalog });
      return 'failed';
    }
    // Priced from another source while PriceCharting is out: the update's summary says why, once.
    if (best && link && main && !main.ok && this.#sources.siteOut(link.source)) mainError = null;

    // A prices-only update leaves pictures alone.
    const image = deps.current.session?.scope === 'prices' ? null : await this.#pictures.fetchImage(card, pictureUrls(card, cat, link, pair, main?.ok ? main.quote.image : null, tcq));
    const date = this.#schedule.today();
    const cutoff = keepFrom(date, deps.keepDays, deps.timeZone);
    const entry = best ? dailyEntry(card, { ...day, best }, { link, pair, cat, fx, at: checkedAt, date, id: deps.ids.next() }) : null;
    const fillFrom = deps.current.session?.scope === 'prices' ? null : tcq;
    // Network work is done: the card as it is now, so nothing the person changed meanwhile is lost.
    const saved = await changePricedCard<{ old: string | null | undefined; notes: readonly string[] } | null>(deps, id, (fresh) => {
      if (!fresh || fresh.pricing?.source === 'off') return { value: null };
      if (link ? !isLinked(fresh.pricing) || fresh.pricing.id !== link.id : isLinked(fresh.pricing)) return { value: null };
      const { patch, notes } = pricedPatch(fresh, { link, info: main?.ok ? main.quote.info : null, mainError, priced: !!best, pair: withPair, disagree, image, cat, tcq: fillFrom, entry, checkedAt, date, cutoff });
      return { value: { old: fresh.officialImageId, notes }, patch };
    });
    if (!saved) return 'skipped';
    for (const note of saved.notes) deps.log.info('pricing', note);
    await this.#pictures.discardOld(saved.old, image);
    return best ? 'updated' : 'noPrice';
  }

  /** Find the products of a card that has none; how it went when it has none still. */
  async #match(id: string, card: PricedCard, { cat, tcq }: Asked, checkedAt: string): Promise<CardOutcome | null> {
    const deps = this.#deps;
    const kept = keptPair(card.pricing?.pair);
    if (pairLinked(kept)) {
      // The product the person chose on the other site stands in until the main one is found (findPair).
      await changePricedCard(deps, id, (fresh) => {
        const stands = keptPair(fresh?.pricing?.pair);
        if (!fresh || isLinked(fresh.pricing) || !pairLinked(stands)) return { value: false };
        const l = fresh.pricing;
        return { value: true, patch: { pricing: { imageUrl: l?.imageUrl ?? null, catalog: l?.catalog ?? null, prefer: l?.prefer ?? null, ...productOf(stands), candidates: null, error: null, pair: null } } };
      });
      return null;
    }
    let found: Awaited<ReturnType<CardMatching['autoMatch']>>;
    try {
      found = await this.#matching.autoMatch(card, kept?.off ? [kept.source] : [], cat, tcq);
    } catch (err) {
      await patchLink(deps, id, { error: messageOf(err), checkedAt });
      return 'failed';
    }
    if (!found.match) {
      await patchLink(deps, id, { source: 'none', candidates: found.candidates, checkedAt, error: null }, true);
      return 'needsMatch';
    }
    await patchLink(deps, id, { ...productOf(found.match), linkedBy: 'auto', linkedAt: checkedAt, candidates: null, error: null, pair: kept ?? found.pair ?? null }, true);
    return null;
  }

  /** What each of a card's products costs today. TCGplayer's price is the card databases' price for the product they name. */
  #quoter(card: PricedCard, { cat, tcq }: Asked, moved: PcProduct | 'gone' | null) {
    return (l: { source: PriceSite; id: string; linkedBy?: 'auto' | 'user' | null | undefined }): Promise<Quote> => {
      if (l.source === 'pricecharting') {
        // The price guide's product, unless the card is graded and the guide has no graded prices
        // for it (as with a guide without graded columns): then PriceCharting's product API, which may.
        const inGuide = this.#deps.current.session?.guide?.get(l.id);
        const fromGuide = inGuide && (!isGraded(card) || Object.keys(inGuide.grades ?? {}).length) ? inGuide : undefined;
        const known = (moved && typeof moved === 'object' && moved.id === l.id ? moved : null) ?? fromGuide ?? null;
        return known ? Promise.resolve(quoteOf(known)) : this.#sources.ask('pricecharting', () => this.#sources.pricecharting().product(l.id)).then(quoteOf);
      }
      const own = fromCatalog(cat, l) ? cat?.tcgplayer : null;
      if (own) return Promise.resolve({ usd: own.usd, image: tcgImage(l.id, 1000), info: null });
      // TCGplayer's own catalog prices the product the databases don't (its set name is TCGplayer's, so it isn't used).
      if (tcq?.productId === l.id && tcq.usd != null) return Promise.resolve({ usd: tcq.usd, image: tcgImage(l.id, 1000), info: { set: null, released: tcq.released, rarity: tcq.rarity } });
      return Promise.reject(new SourceUnavailable(cat ? TCG_NOT_PRICED : 'TCGplayer prices come from the TCGdex card database, which has no price for this card today.'));
    };
  }
}
