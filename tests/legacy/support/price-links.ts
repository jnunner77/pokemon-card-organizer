import type { PriceLinkDeps } from '../../../src/application/pricing/deps.ts';
import { LinkProduct } from '../../../src/application/pricing/link-product.ts';
import { LinkSealedProduct } from '../../../src/application/pricing/link-sealed-product.ts';
import { findProducts } from '../../../src/application/pricing/search-products.ts';
import type { ProductChoice, SealedProduct } from '../../../src/domain/pricing/choice.ts';
import type { Fields } from '../../../src/domain/ledger/document.ts';
import { JsonCardRepository } from '../../../src/infrastructure/json-store/repositories.ts';
import type { Store } from '../../../src/infrastructure/json-store/store.ts';
import { StoreUnitOfWork } from '../../../src/infrastructure/json-store/unit-of-work.ts';
import { LocalEventBus } from '../../../src/infrastructure/local-event-bus.ts';
import { priceLinkFailure, type PriceLinkError } from '../../../src/presentation/pricing/errors.ts';
import type { PriceUpdater } from '../../../server/pricing/updater.ts';

const orThrow = <T>(r: { ok: true; value: T } | { ok: false; error: PriceLinkError }): T => {
  if (!r.ok) throw new Error(priceLinkFailure(r.error).message);
  return r.value;
};

/** The updater with choosing products as the price link use cases do it, over the same ledger. */
export function withPriceLinks(updater: PriceUpdater, store: Store) {
  const unitOfWork = new StoreUnitOfWork(store);
  const deps: PriceLinkDeps = {
    cards: new JsonCardRepository(unitOfWork),
    unitOfWork,
    events: new LocalEventBus(),
    clock: { now: () => updater['now']() },
    log: { info: (message) => updater['log'].info('pricing', message), warn: (message) => updater['log'].warn('pricing', message) },
    prices: updater,
  };
  return Object.assign(updater, {
    link: async (cardId: string, choice: ProductChoice) => orThrow(await new LinkProduct(deps).execute({ cardId, choice })).outcome,
    linkSealed: async (cardId: string, product: SealedProduct | null) => {
      const { outcome, items } = orThrow(await new LinkSealedProduct(deps).execute({ cardId, product }));
      return { outcome, items };
    },
    search: async (card: Fields, query?: string) => orThrow(await findProducts(updater, card, query)),
  });
}
