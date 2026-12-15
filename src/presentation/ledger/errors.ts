import type { ArrangeBinderError } from '#application/ledger/arrange-binder.ts';
import type { ChangePriceEntriesError } from '#application/ledger/change-price-entries.ts';
import type { DeleteBinderError } from '#application/ledger/delete-binder.ts';
import type { DeleteDocumentError } from '#application/ledger/delete-document.ts';
import type { AddressError } from '#application/ledger/documents.ts';
import type { MergeDocumentError } from '#application/ledger/merge-document.ts';
import type { PutDocumentError } from '#application/ledger/put-document.ts';
import { singular } from '#domain/ledger/document.ts';
import { DOCUMENT_ID_RULE } from '#domain/ledger/ids.ts';
import type { PlaceError } from '#domain/ledger/place.ts';
import type { TradeError } from '#domain/ledger/trade.ts';
import { assertNever } from '#shared/result.ts';
import { badRequest } from '../http/errors.ts';
import type { Failure } from '../http/respond.ts';

// From each ledger use case's errors to the HTTP answer. Every switch is exhaustive: a new error
// code fails the build until someone decides its status and words.

const notFound = (message: string): Failure => ({ status: 404, code: 'not_found', message });
const conflict = (message: string): Failure => ({ status: 409, code: 'conflict', message });

const holdsAnother = (name: string | null) => `${name ?? 'Another card'} is in that pocket: a pocket only holds copies of one card.`;

export function documentFailure(e: AddressError | DeleteDocumentError | PutDocumentError | MergeDocumentError): Failure {
  switch (e.code) {
    case 'NO_SUCH_COLLECTION':
      return notFound('No such collection');
    case 'INVALID_ID':
      return badRequest(DOCUMENT_ID_RULE);
    case 'SETTING_BELONGS_TO_SERVER':
      return { status: 403, code: 'forbidden', message: 'That setting belongs to the server.' };
    case 'INVALID_DOCUMENT':
      return badRequest(e.message);
    case 'DOCUMENT_NOT_FOUND':
      return notFound(`No ${singular(e.collection)} with id ${e.id}`);
    case 'BINDER_GONE':
      return conflict("That binder no longer exists, so the card wasn't saved.");
    case 'POCKET_HOLDS_ANOTHER_CARD':
      return conflict(holdsAnother(e.name));
    case 'BINDER_HOLDS_CARDS':
      return conflict(`That binder still holds ${e.cards} card${e.cards === 1 ? '' : 's'}: move them out first, or delete it with its cards (POST /api/binders/:id/delete).`);
    default:
      return assertNever(e);
  }
}

export function deleteBinderFailure(e: DeleteBinderError): Failure {
  switch (e.code) {
    case 'INVALID_ID':
      return badRequest(DOCUMENT_ID_RULE);
    case 'BINDER_CHANGED':
      return { ...conflict('The binder changed meanwhile (a card was added, moved or removed), so nothing was deleted. Look again and try again.'), details: { cards: e.cards } };
    default:
      return assertNever(e);
  }
}

export function priceEntriesFailure(e: ChangePriceEntriesError): Failure {
  switch (e.code) {
    case 'INVALID_ID':
      return badRequest(DOCUMENT_ID_RULE);
    case 'PRICES_SENT_AS_FIELDS':
      return badRequest('Price entries are sent as add, update and remove.');
    case 'CARD_NOT_FOUND':
      return notFound('That card no longer exists.');
    case 'PRICE_ENTRY_GONE':
      return conflict('A price entry was changed or removed meanwhile, so nothing was saved. Try again.');
    case 'BINDER_GONE':
      return conflict("That binder no longer exists, so the card wasn't saved.");
    case 'POCKET_HOLDS_ANOTHER_CARD':
      return conflict(holdsAnother(e.name));
    case 'INVALID_DOCUMENT':
      return badRequest(e.message);
    default:
      return assertNever(e);
  }
}

export function arrangeFailure(e: ArrangeBinderError): Failure {
  switch (e.code) {
    case 'BINDER_NOT_FOUND':
      return notFound('That binder no longer exists.');
    case 'ARRANGEMENT_UNREADABLE':
      return badRequest('Send each card with its page and pocket.');
    case 'BINDER_IS_CASE':
      return badRequest('A display case has no pages or pockets to arrange.');
    case 'BINDER_CHANGED':
      return conflict('The binder changed meanwhile (a card was added, moved or removed), so nothing moved. Try again.');
    case 'POCKET_SHARED':
      return badRequest('Two different cards were given the same pocket: a pocket only holds copies of one card.');
    case 'POCKET_PAST_PAGE':
      return badRequest(`This binder's pages have ${e.pockets} pockets.`);
    case 'INVALID_DOCUMENT':
      return badRequest(e.message);
    default:
      return assertNever(e);
  }
}

export function placeFailure(e: PlaceError): Failure {
  switch (e.code) {
    case 'CARD_GIVEN_TWICE':
      return badRequest('A card was given twice.');
    case 'CARD_DELETED_MEANWHILE':
      return conflict('A card was deleted meanwhile, so nothing moved. Try again.');
    case 'CARD_SOLD':
      return conflict(`${e.name ?? 'A card'} is sold or traded, so it can't go in a binder. Nothing moved.`);
    case 'BINDER_GONE':
      return conflict('That binder no longer exists, so nothing moved.');
    case 'CASE_HAS_NO_POCKETS':
      return badRequest(`${e.binderName ?? 'That display case'} is a display case: it has no pages or pockets.`);
    case 'POCKET_REQUIRED':
      return badRequest('Choose a page and pocket in that binder.');
    case 'POCKET_PAST_PAGE':
      return badRequest('That pocket is past the end of the page.');
    case 'POCKET_HOLDS_ANOTHER_CARD':
      return conflict(`${holdsAnother(e.name)} Nothing moved.`);
    case 'INVALID_DOCUMENT':
      return badRequest(e.message);
    default:
      return assertNever(e);
  }
}

export function tradeFailure(e: TradeError): Failure {
  switch (e.code) {
    case 'NOTHING_TO_RECORD':
      return badRequest('The trade has no cards to record.');
    case 'CARD_GIVEN_TWICE':
      return badRequest('A card was given twice.');
    case 'CARD_DELETED_MEANWHILE':
      return conflict('A card in the trade was deleted meanwhile, so nothing was recorded.');
    case 'CARD_NOT_HELD':
      return conflict(`${e.name ?? 'A card of yours'} is already sold, traded or a placeholder, so nothing was recorded.`);
    case 'NOT_A_PLACEHOLDER':
      return conflict(`${e.name ?? 'That card'} isn't a placeholder any more, so nothing was recorded.`);
    case 'CARD_ID_TAKEN':
      return conflict("A new card's id is already taken, so nothing was recorded. Try again.");
    case 'BINDER_GONE':
      return conflict('A binder in the trade no longer exists, so nothing was recorded.');
    case 'TRADE_NOT_FOUND':
      return notFound('That trade is already undone.');
    case 'TRADED_CARD_GONE_ON':
      return conflict(`${e.name ?? 'A card you got in this trade'} has been sold or traded since, so the trade can't be undone. Undo that sale first.`);
    case 'INVALID_ID':
      return badRequest(DOCUMENT_ID_RULE);
    case 'INVALID_DOCUMENT':
      return badRequest(e.message);
    case 'PRICES_SENT_AS_FIELDS':
      return badRequest('Price entries are sent as add, update and remove.');
    case 'PRICE_ENTRY_GONE':
      return conflict('A price entry was changed or removed meanwhile, so nothing was saved. Try again.');
    default:
      return assertNever(e);
  }
}
