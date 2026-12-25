import type { RebuildError } from '#application/pricing/rebuild-past-prices.ts';
import type { ChooseProductError } from '#application/pricing/choose-product.ts';
import type { RefreshPriceError } from '#application/pricing/refresh-price.ts';
import type { SearchProductsError } from '#application/pricing/search-products.ts';
import { assertNever } from '#shared/result.ts';
import { badRequest } from '../http/errors.ts';
import type { Failure } from '../http/respond.ts';

export type PriceLinkError = SearchProductsError | ChooseProductError | RefreshPriceError;

export const NO_SUCH_CARD: Failure = { status: 404, code: 'not_found', message: 'No such card' };

export function priceLinkFailure(e: PriceLinkError): Failure {
  switch (e.code) {
    case 'CARD_NOT_FOUND':
      return NO_SUCH_CARD;
    case 'PRICES_OFF':
      return { status: 503, code: 'unavailable', message: 'Automatic pricing is turned off on this server' };
    case 'INVALID_CHOICE':
    case 'INVALID_DOCUMENT':
      return badRequest(e.message);
    case 'NOT_MATCHED':
      return badRequest('Match the card on one price site first.');
    case 'SEALED_HAS_NO_PREFERENCE':
      return badRequest("A sealed item is priced by the ledger's method; TCGplayer's price alone is only for cards.");
    case 'SOLD_OR_TRADED':
      return badRequest("A sold or traded item isn't priced, so its PriceCharting product can't be changed.");
    case 'SEALED_KEEPS_PRODUCT':
      return badRequest('A sealed item keeps the TCGplayer product it was added with; only its PriceCharting product can be chosen.');
    case 'INVALID_PRODUCT_ID':
      return badRequest('Not a PriceCharting product id.');
    case 'NOT_LINKED_TO_TCGPLAYER':
      return badRequest('Not linked to a TCGplayer product: add it with Add sealed first.');
    case 'PRODUCT_GONE':
    case 'SOURCE_REFUSED':
    case 'NO_TOKEN':
    case 'SITE_OUT':
    case 'SOURCE_UNAVAILABLE':
      return { status: 502, code: 'upstream_error', message: e.message };
    default:
      return assertNever(e);
  }
}

export type PriceRunError =
  | { readonly code: 'PRICES_OFF' }
  | { readonly code: 'PRICES_UNAVAILABLE' }
  | { readonly code: 'PRICECHARTING_UNAVAILABLE' }
  | { readonly code: 'INVALID_RUN_REQUEST' }
  | RebuildError;

export function priceRunFailure(e: PriceRunError): Failure {
  switch (e.code) {
    case 'PRICES_OFF':
      return { status: 503, code: 'unavailable', message: 'Automatic pricing is turned off on this server' };
    case 'PRICES_UNAVAILABLE':
      return badRequest('Automatic prices are not available on this server.');
    case 'PRICECHARTING_UNAVAILABLE':
      return badRequest('PriceCharting prices are not available on this server.');
    case 'INVALID_RUN_REQUEST':
      return badRequest('Choose what to update: all, prices or pictures.');
    case 'UPDATE_RUNNING':
      return { status: 409, code: 'busy', message: 'A price update is running. Try again when it has finished.' };
    case 'NOT_SAVED':
      return { status: 409, code: 'busy', message: e.message };
    default:
      return assertNever(e);
  }
}
