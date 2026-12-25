import type { ChangePriceEntriesInput } from '#application/ledger/change-price-entries.ts';
import type { PriceEntry } from '#domain/cards/price-entries.ts';
import { MAX_PAGE, MAX_POCKETS } from '#domain/cards/card-fields.ts';
import type { PocketMove } from '#domain/ledger/arrange.ts';
import { isDocumentId } from '#domain/ledger/ids.ts';
import type { Placement } from '#domain/ledger/place.ts';
import type { GivenCard, ReceivedCard, TradeRecord } from '#domain/ledger/trade.ts';
import { isCount, isRecord, isText, listOf } from '../http/parse.ts';

// The ledger routes' request bodies, checked by hand. Each returns null when the body isn't the
// shape the route takes; the route answers with what to send instead.

const MAX_ENTRIES = 2000;
const MAX_MOVES = 5000;

const priceEntry = (v: unknown): PriceEntry | null => {
  if (!isRecord(v)) return null;
  const id = v['id'];
  return isText(id, 1, 64) ? { ...v, id } : null;
};

/** POST /api/cards/:id/prices: { add?, update?, remove?, fields? } and nothing else. */
export function priceChange(body: unknown): Omit<ChangePriceEntriesInput, 'cardId'> | null {
  if (!isRecord(body)) return null;
  if (Object.keys(body).some((k) => !['add', 'update', 'remove', 'fields'].includes(k))) return null;
  const entries = (v: unknown) => (v === undefined ? undefined : listOf(v, priceEntry, { max: MAX_ENTRIES }));
  const add = entries(body['add']);
  const update = entries(body['update']);
  const remove = body['remove'] === undefined ? undefined : listOf(body['remove'], (id) => (isText(id, 1, 64) ? id : null), { max: MAX_ENTRIES });
  const fields = body['fields'];
  if (add === null || update === null || remove === null || (fields !== undefined && !isRecord(fields))) return null;
  return { add, update, remove, fields };
}

const pocketMove = (v: unknown): PocketMove | null => {
  if (!isRecord(v)) return null;
  const { id, page, slot } = v;
  return isDocumentId(id) && isCount(page, 1, MAX_PAGE) && isCount(slot, 1, MAX_POCKETS) ? { cardId: id, page, slot } : null;
};

/** POST /api/binders/:id/arrange: { moves: [{ id, page, slot }], saveLayout? }. */
export function arrangement(body: unknown): { moves: PocketMove[]; saveLayout: boolean } | null {
  if (!isRecord(body)) return null;
  const moves = listOf(body['moves'], pocketMove, { max: MAX_MOVES });
  const saveLayout = body['saveLayout'];
  if (moves === null || (saveLayout !== undefined && typeof saveLayout !== 'boolean')) return null;
  return { moves, saveLayout: saveLayout === true };
}

/** POST /api/binders/:id/delete: { cards: n }, how many cards the page showed in the binder. */
export function binderDeletion(body: unknown): { cards: number } | null {
  if (!isRecord(body) || Object.keys(body).length !== 1) return null;
  const { cards } = body;
  return isCount(cards, 0, 1_000_000) ? { cards } : null;
}

/** A card to a binder's page and pocket, or to a display case or nowhere with a blank page and pocket. */
const placement = (v: unknown): Placement | null => {
  if (!isRecord(v)) return null;
  const { id, binderId, page, slot } = v;
  if (!isDocumentId(id)) return null;
  if (isDocumentId(binderId) && isCount(page, 1, MAX_PAGE) && isCount(slot, 1, MAX_POCKETS)) return { cardId: id, binderId, page, slot };
  if ((binderId === null || isDocumentId(binderId)) && page === null && slot === null) return { cardId: id, binderId, page: null, slot: null };
  return null;
};

/** POST /api/cards/place: { moves: [{ id, binderId, page, slot }] }, at least one. */
export function placements(body: unknown): Placement[] | null {
  return isRecord(body) ? listOf(body['moves'], placement, { min: 1, max: MAX_MOVES }) : null;
}

const MAX_TRADE_CARDS = 200;
const MAX_TRADE_ENTRIES = 5;

const tradeEntries = (v: unknown) => (v === undefined ? [] : listOf(v, priceEntry, { max: MAX_TRADE_ENTRIES }));

const givenCard = (v: unknown): GivenCard | null => {
  if (!isRecord(v)) return null;
  const { id, sale, entry } = v;
  const e = priceEntry(entry);
  return isDocumentId(id) && isRecord(sale) && e ? { cardId: id, sale, entry: e } : null;
};

const receivedCard = (v: unknown): ReceivedCard | null => {
  if (!isRecord(v)) return null;
  const { id, placeholder, binderId, doc, grader, grade } = v;
  const entries = tradeEntries(v['entries']);
  if (!isDocumentId(id) || entries === null) return null;
  if (placeholder === true) return isText(grader, 0, 20) && isText(grade, 0, 20) ? { kind: 'placeholder', cardId: id, grader, grade, entries } : null;
  if (placeholder !== undefined && placeholder !== false) return null;
  return isRecord(doc) && (binderId === null || isDocumentId(binderId)) ? { kind: 'new', cardId: id, doc, binderId, entries } : null;
};

/**
 * POST /api/trades: { id, summary?, given: [{ id, sale, entry }], received: [{ id, binderId, doc,
 * entries } or { id, placeholder: true, grader, grade, entries }] }.
 */
export function tradeRecord(body: unknown): TradeRecord | null {
  if (!isRecord(body) || !isDocumentId(body['id'])) return null;
  const summary = body['summary'] ?? {};
  const given = listOf(body['given'], givenCard, { max: MAX_TRADE_CARDS });
  const received = listOf(body['received'], receivedCard, { max: MAX_TRADE_CARDS });
  return given && received && isRecord(summary) ? { tradeId: body['id'], summary, given, received } : null;
}

/** The open trade a trade is recorded from, if the body names one. */
export function openTradeIdOf(body: unknown): string | null {
  return isRecord(body) && isDocumentId(body['openTradeId']) ? body['openTradeId'] : null;
}
