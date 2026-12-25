// What the ledger stores now lives in the domain (src/domain/ledger, cards, binders, settings).
// This is what the Express code still uses until the request pipeline moves.

export { COLLECTIONS, type Collection, MAX_DOC_BYTES } from '#domain/ledger/document.ts';
export { type Doc, InvalidDoc, validateDoc } from '#infrastructure/json-store/store.ts';
