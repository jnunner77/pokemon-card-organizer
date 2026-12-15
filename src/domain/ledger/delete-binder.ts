import { err, ok, type Result } from '#shared/result.ts';
import type { Binder } from '../binders/binder.ts';
import type { Card } from '../cards/card.ts';

// Deleting a binder (or display case) together with the cards in it. The page says how many cards
// it showed; if the binder holds a different number now, nothing is deleted. A sold or traded
// card is outside any binder (its binderId is blank), so it stays. A binder holding cards can't be
// deleted on its own: that would leave its cards pointing at nothing.

/** The binder holds another number of cards than the one the caller confirmed. */
export type BinderChanged = { readonly code: 'BINDER_CHANGED'; readonly cards: number };

/** The binder still holds cards, so it can't be deleted without them. */
export type BinderHoldsCards = { readonly code: 'BINDER_HOLDS_CARDS'; readonly cards: number };

/** The cards that are in this binder now (owned cards and placeholders). */
export function cardsInBinder(binderId: string, cards: readonly Card[]): Card[] {
  return cards.filter((c) => c.place.binderId === binderId);
}

/**
 * Delete the binder and the cards in it, if there are exactly the expected number. Returns the
 * cards deleted; sold and traded cards, and cards in other binders, are not touched.
 */
export function deleteBinder(binder: Binder, cards: readonly Card[], expectedCards: number, at: Date): Result<readonly Card[], BinderChanged> {
  const inBinder = cardsInBinder(String(binder.id), cards);
  if (inBinder.length !== expectedCards) return err({ code: 'BINDER_CHANGED', cards: inBinder.length });
  for (const card of inBinder) card.delete(at);
  binder.delete(at);
  return ok(inBinder);
}

/** A binder may be deleted by itself only when no card is in it. */
export function mayDeleteAlone(binderId: string, cards: readonly Card[]): Result<void, BinderHoldsCards> {
  const inBinder = cardsInBinder(binderId, cards);
  return inBinder.length === 0 ? ok(undefined) : err({ code: 'BINDER_HOLDS_CARDS', cards: inBinder.length });
}
