import { numberWithTotal } from '#domain/catalog/any-card.ts';
import { everyCopyStamps } from '#domain/catalog/printings.ts';
import { mapRarity } from '#domain/catalog/rarity.ts';
import { tcgplayerUrl } from '#domain/catalog/tcgplayer.ts';
import { catalogMismatch, chooseMatch, searchQuery } from '#domain/pricing/matching.ts';
import type { PriceBlend } from '#domain/pricing/price-method.ts';
import { round2 } from '#domain/pricing/priced-card.ts';
import type { PcProduct } from '#domain/pricing/pricecharting.ts';
import type { TcgplayerCard } from '#domain/pricing/tcgplayer-products.ts';
import { messageOf } from '../catalog/errors.ts';
import type { AnyCardPrices, AnyCardPricing, AnyCardToPrice, LookupPrinting } from '../catalog/ports.ts';
import type { LookupPrices } from './ports.ts';

// Today's prices for any card, in the ledger or not (Find a card → Any card), worked out the way
// the daily update would price it: TCGplayer's own catalog for a printing the card database has no
// TCGplayer price for, PriceCharting's product for each printing (asked alongside TCGplayer's
// catalog, not after it), and the price method's blend. Nothing is saved. The card itself comes from
// the card database (catalog/show-any-card.ts).

/** The card as TCGplayer's catalog is asked about it. */
const tcgcsvCard = (o: AnyCardToPrice, p: { variant: string }): TcgplayerCard => ({
  name: o.card.name,
  set: o.card.set.name,
  setCode: o.setCode,
  number: numberWithTotal(o.card.localId, o.total),
  variant: p.variant,
  rarity: mapRarity(o.card.rarity),
  tcgdexSet: o.card.set.name,
});

/** Prices any card with the daily update's sources and method; without one, from the card database alone. */
export class TodaysPrices implements AnyCardPricing {
  readonly #blend: PriceBlend;
  readonly #prices: LookupPrices | undefined;

  constructor(blend: PriceBlend, prices?: LookupPrices) {
    this.#blend = blend;
    this.#prices = prices;
  }

  /** Asks TCGplayer's catalog about each printing it would be asked about, one at a time; whatever it answers is kept by the catalog for price(). */
  async warm(o: AnyCardToPrice): Promise<void> {
    const prices = this.#prices;
    if (!prices) return;
    for (const p of o.printings) {
      if (p.tcgplayer) continue;
      try {
        await prices.lookupTcgplayer(tcgcsvCard(o, p), p.product);
      } catch {
        // Warming only; price() asks again and reports it.
      }
    }
  }

  rates(): { readonly usd: number } {
    return this.#prices?.savedRates() ?? { usd: 1.37 };
  }

  async price(o: AnyCardToPrice): Promise<AnyCardPrices> {
    const { card: td, parentSet } = o;
    const prices = this.#prices;
    const notes: string[] = [];
    const rates = this.rates();
    const method = prices?.priceMethod() ?? this.#blend.settings(null);
    const base = o.printings.map((p) => ({ ...p }));

    // PriceCharting is asked while TCGplayer's catalog is looking; its answer is awaited below.
    const pcAsked = prices
      ? prices.lookupProducts(searchQuery({ name: td.name, number: td.localId })).then(
          (found): { products: readonly PcProduct[]; failed: false } => ({ products: found, failed: false }),
          (err: unknown): { products: readonly PcProduct[]; failed: true; reason: string } => ({ products: [], failed: true, reason: messageOf(err) }),
        )
      : null;

    // As the daily update does: TCGplayer's own catalog for a printing the card databases have no TCGplayer price for.
    if (prices) {
      const failed: { label: string; reason: string }[] = [];
      await Promise.all(
        base.map(async (p) => {
          if (p.tcgplayer) return;
          try {
            const q = await prices.lookupTcgplayer(tcgcsvCard(o, p), p.product);
            if (q?.usd != null) p.tcgplayer = { usd: q.usd, productId: q.productId };
          } catch (err) {
            failed.push({ label: p.label, reason: messageOf(err) });
          }
        }),
      );
      const [first] = failed;
      if (first) {
        const which = base.filter((p) => failed.some((f) => f.label === p.label)).map((p) => p.label);
        notes.push(`No TCGplayer price from TCGplayer's catalog (tcgcsv.com) for the ${which.join(', ')} printing${which.length === 1 ? '' : 's'}: it didn't answer (${first.reason}).`);
      }
    }

    let products: readonly PcProduct[] = [];
    let asked = !!prices;
    if (pcAsked) {
      const result = await pcAsked;
      products = result.products;
      asked = !result.failed;
      if (result.failed) notes.push(`No PriceCharting prices: ${result.reason}`);
    }

    const stamps = everyCopyStamps(td);
    const printings = base.map((p): { printing: LookupPrinting; product: string | null } => {
      const card = { name: td.name, number: td.localId, set: td.set.name, variant: p.variant };
      let pc = asked ? chooseMatch(card, products, stamps).match : null;
      // A reprint sub-set's card (30th Classic Collection) is PriceCharting's under the set it belongs to (30th Celebration).
      if (asked && !pc && parentSet) pc = chooseMatch({ ...card, set: parentSet }, products, stamps).match;
      const quotes: Record<string, number> = {};
      if (pc?.usd != null) quotes['pricecharting'] = pc.usd;
      if (p.tcgplayer) quotes['tcgplayer'] = p.tcgplayer.usd;
      // As the daily update does: TCGdex's prices count only when its card is PriceCharting's product's set and printing.
      const leftOut = quotes['pricecharting'] != null && quotes['tcgplayer'] != null ? catalogMismatch(card, pc, td.set.name, parentSet) : null;
      if (leftOut) delete quotes['tcgplayer'];
      const picked = this.#blend.price(quotes, method);
      const grades = Object.entries(pc?.grades ?? {}).map(([label, usd]) => ({ label, usd, cad: round2(usd * rates.usd) }));
      return {
        printing: {
          label: p.label,
          variant: p.variant,
          tcgplayer: p.tcgplayer ? { usd: p.tcgplayer.usd, url: p.tcgplayer.productId ? tcgplayerUrl(p.tcgplayer.productId) : null } : null,
          pricecharting: pc ? { id: pc.id, url: pc.url, title: pc.title, usd: pc.usd, grades } : null,
          leftOut,
          price: picked ? { usd: picked.usd, cad: round2(picked.usd * rates.usd), where: picked.where, summary: picked.summary } : null,
        },
        product: p.tcgplayer?.productId ?? null,
      };
    });
    if (asked && !printings.some((p) => p.printing.pricecharting)) notes.push('PriceCharting has no certain match for this card.');
    return { printings, rates, notes };
  }
}
