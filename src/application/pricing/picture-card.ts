import { isSealed } from '#domain/cards/sealed.ts';
import { cardLabel } from '#domain/catalog/details.ts';
import { tcgImage } from '#domain/catalog/tcgplayer.ts';
import type { CatalogQuote } from '#domain/pricing/catalog-quote.ts';
import { isLinked, pairLinked } from '#domain/pricing/links.ts';
import { hostOf, pictureUrls } from '#domain/pricing/pictures.ts';
import type { PricedCard } from '#domain/pricing/priced-card.ts';
import type { CardOutcome } from '#domain/pricing/run.ts';
import type { TcgplayerQuote } from '#domain/pricing/tcgplayer-products.ts';
import { messageOf } from '../catalog/errors.ts';
import { cardNow, changePricedCard } from './change-priced-card.ts';
import type { PriceSources } from './price-sources.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

export interface Picture {
  readonly id: string;
  readonly url: string;
}

/** Cards' official pictures: which to fetch, and fetching them. */
export class PictureCard {
  readonly #deps: PriceUpdateDeps;
  readonly #sources: PriceSources;

  constructor(deps: PriceUpdateDeps, sources: PriceSources) {
    this.#deps = deps;
    this.#sources = sources;
  }

  /**
   * Picture one card (a picture update): the best picture its TCGplayer product and TCGdex have,
   * without logging a price. 'updated' when it got a new picture, 'noPicture' when it still has
   * none, 'skipped' when it keeps the one it has.
   */
  async updatePicture(id: string): Promise<CardOutcome> {
    const card = cardNow(this.#deps, id);
    if (!card) return 'skipped';
    if (card.pricing?.source === 'off') return 'off';
    if (card.status === 'sold' || card.status === 'traded') return 'skipped';
    if (isSealed(card)) return this.savePicture(id, card, null, null);
    const cat = await this.#sources.databaseQuote(card);
    const tcq = await this.#sources.tcgcsvQuote(card, cat);
    return this.savePicture(id, card, cat, tcq);
  }

  /** Fetch and save the best picture for a card whose TCGdex quote (and TCGplayer catalog quote) are known; no price is logged. */
  async savePicture(id: string, card: PricedCard, cat: CatalogQuote | null, tcq: TcgplayerQuote | null): Promise<CardOutcome> {
    const link = isLinked(card.pricing) ? card.pricing : null;
    const pair = link && pairLinked(link.pair) && link.pair.source !== link.source ? link.pair : null;
    const mainImage = link?.source === 'tcgplayer' ? tcgImage(link.id, 1000) : null;
    const image = await this.fetchImage(card, pictureUrls(card, cat, link, pair, mainImage, tcq));
    // Network work is done: re-read the card so nothing the person changed meanwhile is lost.
    const saved = await changePricedCard<{ old: string | null | undefined } | null>(this.#deps, id, (fresh) => {
      if (!fresh || fresh.pricing?.source === 'off') return { value: null };
      const value = { old: fresh.officialImageId };
      if (!image && !cat) return { value };
      const pricing = { ...(fresh.pricing ?? { source: 'none' }), ...(image ? { imageUrl: image.url } : {}), ...(cat ? { catalog: { tcgdexId: cat.tcgdexId } } : {}) };
      return { value, patch: { pricing, ...(image ? { officialImageId: image.id } : {}) } };
    });
    if (!saved) return 'skipped';
    await this.discardOld(saved.old, image);
    return image ? 'updated' : saved.old && this.#deps.pictures.has(saved.old) ? 'skipped' : 'noPicture';
  }

  /** After a new picture is saved: the old one goes, unless something else still refers to it. */
  async discardOld(old: string | null | undefined, image: Picture | null): Promise<void> {
    if (image && old && old !== image.id && !(await this.#deps.ledgerPhotos.referenced()).has(old)) this.#deps.pictures.discard(old);
  }

  /**
   * Download the first of `urls` (best first) that comes, when the card doesn't have it yet; one that
   * fails gives way to the next. Null when the card already has the best that comes, or none did.
   */
  async fetchImage(card: PricedCard, urls: readonly (string | null | undefined)[]): Promise<Picture | null> {
    const { pictures, current, log } = this.#deps;
    const errors: string[] = [];
    for (const url of [...new Set(urls.filter((u): u is string => !!u))]) {
      if (card.officialImageId && card.pricing?.imageUrl === url && pictures.has(card.officialImageId)) return null;
      current.step('downloading its picture');
      try {
        const saved = await pictures.download(url);
        if (errors.length) log.info('pricing', `${cardLabel(card)}: picture from ${hostOf(url)} (${errors.join('; ')})`);
        return { id: saved.id, url };
      } catch (err) {
        errors.push(`${hostOf(url)}: ${messageOf(err)}`);
      }
    }
    if (errors.length) log.warn('pricing', `No new image for ${cardLabel(card)}: ${errors.join('; ')}`);
    return null;
  }
}
