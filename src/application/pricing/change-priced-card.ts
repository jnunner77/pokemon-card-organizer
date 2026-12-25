import type { CardId } from '#domain/cards/card.ts';
import type { InvalidDocument } from '#domain/ledger/check-document.ts';
import type { Fields } from '#domain/ledger/document.ts';
import { documentId } from '#domain/ledger/ids.ts';
import { type PriceLink, relinked } from '#domain/pricing/links.ts';
import { isPricedCard, type PricedCard } from '#domain/pricing/priced-card.ts';
import { ok } from '#shared/result.ts';
import { commit } from '../ledger/commit.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

/** What a change makes of the card: an answer, and the fields to save (none: the card isn't saved). */
export interface CardChangeOutcome<T> {
  readonly value: T;
  readonly patch?: Fields;
}

/** The card as it is now; undefined when it's gone. */
export function cardNow(deps: Pick<PriceUpdateDeps, 'ledger'>, id: string): PricedCard | undefined {
  const fields = deps.ledger.card(id);
  return fields && isPricedCard(fields) ? fields : undefined;
}

/**
 * Change a card as it is now, as one unit of work. `change` may run again if the ledger changed
 * meanwhile, so it has no side effects. A change the card refuses is thrown.
 */
export async function changePricedCard<T>(deps: Pick<PriceUpdateDeps, 'cards' | 'unitOfWork' | 'events' | 'clock'>, id: string, change: (card: PricedCard | undefined) => CardChangeOutcome<T>): Promise<T> {
  const cardId = documentId<CardId>(id);
  if (!cardId.ok) return change(undefined).value;
  const at = deps.clock.now();
  const done = await commit<T, InvalidDocument>(deps, async () => {
    const card = await deps.cards.findById(cardId.value);
    const fields = card?.fields;
    const r = change(fields && isPricedCard(fields) ? fields : undefined);
    if (!card || !r.patch) return ok({ value: r.value, events: [] });
    const merged = card.merge(r.patch, at);
    if (!merged.ok) return merged;
    await deps.cards.save(card);
    return ok({ value: r.value, events: card.pullEvents() });
  });
  if (!done.ok) throw new Error(done.error.message);
  return done.value;
}

/** Change the card's link. `replace` starts a fresh link (keeping a pair the person decided on); otherwise fields are merged into it. */
export async function patchLink(deps: Pick<PriceUpdateDeps, 'cards' | 'unitOfWork' | 'events' | 'clock'>, id: string, link: Partial<PriceLink>, replace = false): Promise<void> {
  await changePricedCard(deps, id, (card) => (card ? { value: true, patch: { pricing: relinked(card.pricing, link, replace) } } : { value: false }));
}
