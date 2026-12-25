import { isSealed } from '#domain/cards/sealed.ts';
import { type InvalidChoice, productChoiceFrom, sealedChoice, type SealedChoiceError } from '#domain/pricing/choice.ts';
import { err, type Result } from '#shared/result.ts';
import { readCard } from '../catalog/cards.ts';
import type { PriceLinkDeps } from './deps.ts';
import type { LinkedCard, LinkProduct, LinkProductError } from './link-product.ts';
import type { LinkedSealed, LinkSealedProduct, LinkSealedProductError } from './link-sealed-product.ts';

export type ChooseProductError = InvalidChoice | SealedChoiceError | LinkProductError | LinkSealedProductError;

/** The choice made for a card on the page: a sealed item's, or a card's. */
export class ChooseProduct {
  readonly #deps: PriceLinkDeps;
  readonly #link: LinkProduct;
  readonly #linkSealed: LinkSealedProduct;

  constructor(deps: PriceLinkDeps, link: LinkProduct, linkSealed: LinkSealedProduct) {
    this.#deps = deps;
    this.#link = link;
    this.#linkSealed = linkSealed;
  }

  async execute({ cardId, choice: raw }: { readonly cardId: string; readonly choice: unknown }): Promise<Result<LinkedCard | LinkedSealed, ChooseProductError>> {
    const card = await readCard(this.#deps, cardId);
    if (!card) return err({ code: 'CARD_NOT_FOUND' });
    const choice = productChoiceFrom(raw);
    if (!choice.ok) return choice;
    if (!isSealed(card)) return this.#link.execute({ cardId, choice: choice.value });
    const product = sealedChoice(card, choice.value);
    if (!product.ok) return product;
    return this.#linkSealed.execute({ cardId, product: product.value });
  }
}
