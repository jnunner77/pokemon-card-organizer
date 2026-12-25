import { isSealed } from '#domain/cards/sealed.ts';
import { sealedMarketUsd } from '#domain/catalog/sealed-products.ts';
import { tcgImage } from '#domain/catalog/tcgplayer.ts';
import { keepFrom } from '#domain/pricing/calendar.ts';
import { sealedDayPrice, sealedEntry, sealedPatch } from '#domain/pricing/card-pricing.ts';
import { relinked } from '#domain/pricing/links.ts';
import { languageOf } from '#domain/pricing/matching.ts';
import type { PcProduct } from '#domain/pricing/pricecharting.ts';
import type { PricedCard } from '#domain/pricing/priced-card.ts';
import type { CardOutcome } from '#domain/pricing/run.ts';
import { messageOf } from '../catalog/errors.ts';
import { changePricedCard, patchLink } from './change-priced-card.ts';
import { ProductGone } from './errors.ts';
import type { PictureCard } from './picture-card.ts';
import type { PriceSchedule } from './price-schedule.ts';
import { NO_TOKEN, type PriceSources } from './price-sources.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

/**
 * A sealed item is priced at TCGplayer's market price for the product it was added with (its
 * set's prices on tcgcsv.com) and, when the person chose one, at PriceCharting's price for its
 * product there (its pair), combined by the price method as a card's are. It's never matched,
 * so TCGdex and grades aren't asked. Either site failing alone leaves the other's price.
 */
export class PriceSealedItem {
  readonly #deps: PriceUpdateDeps;
  readonly #sources: PriceSources;
  readonly #schedule: PriceSchedule;
  readonly #pictures: PictureCard;

  constructor(deps: PriceUpdateDeps, sources: PriceSources, schedule: PriceSchedule, pictures: PictureCard) {
    this.#deps = deps;
    this.#sources = sources;
    this.#schedule = schedule;
    this.#pictures = pictures;
  }

  async execute(id: string, card: PricedCard, rate?: number): Promise<CardOutcome> {
    const deps = this.#deps;
    const sources = this.#sources;
    const checkedAt = deps.clock.now().toISOString();
    const lang = languageOf(card.language);
    const source = sources.tcgplayerCatalog(lang);
    const productId = card.pricing?.source === 'tcgplayer' ? card.pricing.id : null;
    const groupId = card.pricing?.groupId;
    const pair = card.pricing?.pair;
    const pcLink = pair && pair.source === 'pricecharting' && pair.id && /^\d{1,12}$/.test(pair.id) && !pair.off ? { ...pair, id: pair.id } : null;
    const unused = `TCGplayer's ${lang === 'japanese' ? 'Japanese ' : ''}catalog isn't used on this server, so this item isn't priced.`;
    if (!source && !pcLink) {
      await patchLink(deps, id, { error: unused, checkedAt });
      return 'skipped';
    }
    if (!productId || !groupId) {
      await patchLink(deps, id, { error: 'Not linked to a TCGplayer product: add it with Add sealed to price it.', checkedAt });
      return 'skipped';
    }
    let tcgUsd: number | null = null;
    let tcgError: string | null = null;
    let tcgFailed = false;
    if (source) {
      try {
        const s = await sources.ask('tcgplayer', () => source.group(groupId));
        tcgUsd = sealedMarketUsd(s.prices, Number(productId));
        if (tcgUsd == null) tcgError = 'TCGplayer has no market price for this product today.';
      } catch (err) {
        tcgError = messageOf(err);
        tcgFailed = true;
      }
    } else {
      tcgError = unused;
      tcgFailed = true;
    }
    let pcProduct: PcProduct | null = null;
    let pcError: string | null = null;
    if (pcLink) {
      if (!deps.pricecharting?.ready) pcError = NO_TOKEN;
      else {
        try {
          pcProduct = deps.current.session?.guide?.get(pcLink.id) ?? (await sources.ask('pricecharting', () => sources.pricecharting().product(pcLink.id)));
          if (pcProduct.usd == null) pcError = 'PriceCharting has no price for this product today.';
        } catch (err) {
          pcError = err instanceof ProductGone ? `PriceCharting has no product ${pcLink.id} any more. Choose another with Change PriceCharting product.` : messageOf(err);
        }
      }
    }
    const pcUsd = pcProduct?.usd ?? null;
    if (tcgFailed && pcUsd == null) {
      // The card as it is then: a PriceCharting product removed or changed meanwhile isn't put back.
      return changePricedCard<CardOutcome>(deps, id, (now) => {
        if (!now || !isSealed(now) || now.pricing?.id !== productId) return { value: 'skipped' };
        const np = now.pricing?.pair;
        const keep = pcLink && np && np.source === 'pricecharting' && np.id === pcLink.id && !np.off ? { pair: { ...np, checkedAt, error: pcError } } : {};
        return { value: 'failed', patch: { pricing: relinked(now.pricing, { error: tcgError, checkedAt, ...keep }, false) } };
      });
    }
    const image = deps.current.session?.scope === 'prices' || !source ? null : await this.#pictures.fetchImage(card, [tcgImage(productId, 1000)]);
    const { quotes, picked } = sealedDayPrice({ tcgUsd, pcUsd }, { blend: deps.blend, method: this.#schedule.priceMethod() });
    const fx = rate ?? (Number(deps.ledger.main()['usdToCad']) || 1.37);
    const date = this.#schedule.today();
    const cutoff = keepFrom(date, deps.keepDays, deps.timeZone);
    const entry = picked ? sealedEntry(picked, quotes, { fx, at: checkedAt, date, id: deps.ids.next() }) : null;
    // Network work is done: the card as it is now, so nothing the person changed meanwhile is lost.
    const saved = await changePricedCard<{ old: string | null | undefined } | null>(deps, id, (fresh) => {
      if (!fresh || !isSealed(fresh) || fresh.pricing?.id !== productId || fresh.status === 'sold' || fresh.status === 'traded') return { value: null };
      const fp = fresh.pricing?.pair;
      const freshPc = fp && fp.source === 'pricecharting' && fp.id && !fp.off ? fp.id : null;
      if (freshPc !== (pcLink?.id ?? null)) return { value: null };
      return { value: { old: fresh.officialImageId }, patch: sealedPatch(fresh, { entry, tcgError, pcError, pcLinked: !!pcLink, pcProduct, image, checkedAt, date, cutoff }) };
    });
    if (!saved) return 'skipped';
    await this.#pictures.discardOld(saved.old, image);
    return picked ? 'updated' : 'noPrice';
  }
}
