import { isSealed } from '#domain/cards/sealed.ts';
import { isCardDatabaseId } from '#domain/catalog/tcgdex.ts';
import { catalogLanguage, matchLanguage } from '#domain/catalog/japanese.ts';
import type { Fields } from '#domain/ledger/document.ts';
import { err, ok, type Result } from '#shared/result.ts';
import { readCard } from './cards.ts';
import type { CatalogDeps } from './deps.ts';
import { stillBuilding, type JapaneseUnavailable } from './errors.ts';
import type { FillCardDetails, FillResult } from './fill-card-details.ts';

export interface ChooseMatchInput {
  readonly cardId: string;
  /** The TCGdex card id the person chose, as the page sent it. */
  readonly matchId: unknown;
}

export type ChooseMatchError =
  | { readonly code: 'CARD_NOT_FOUND' }
  | { readonly code: 'INVALID_MATCH' }
  /** A sealed item isn't in the card database. */
  | { readonly code: 'NOT_A_CARD' }
  /** A Japanese card can't be given an English match, nor an English card a Japanese one. */
  | { readonly code: 'WRONG_LANGUAGE' }
  | JapaneseUnavailable
  | { readonly code: 'LOOKUP_FAILED' };

/**
 * "This is my card": one of several matches, or a name suggested for a card not found. The card
 * takes that card's details (where it has blanks), and is priced, as its set is known now.
 */
export class ChooseMatch {
  readonly #deps: Pick<CatalogDeps, 'cards' | 'japanese' | 'unitOfWork' | 'events' | 'pricing'>;
  readonly #fill: Pick<FillCardDetails, 'execute'>;

  constructor(deps: Pick<CatalogDeps, 'cards' | 'japanese' | 'unitOfWork' | 'events' | 'pricing'> & { readonly fillCard: Pick<FillCardDetails, 'execute'> }) {
    this.#deps = deps;
    this.#fill = deps.fillCard;
  }

  async execute(input: ChooseMatchInput): Promise<Result<{ readonly result: FillResult; readonly card: Fields | undefined }, ChooseMatchError>> {
    const before = await readCard(this.#deps, input.cardId);
    if (!before) return err({ code: 'CARD_NOT_FOUND' });
    if (isSealed(before)) return err({ code: 'NOT_A_CARD' });
    if (!isCardDatabaseId(input.matchId)) return err({ code: 'INVALID_MATCH' });
    const japanese = catalogLanguage(before['language']) === 'ja';
    if (japanese !== (matchLanguage(input.matchId) === 'ja')) return err({ code: 'WRONG_LANGUAGE' });
    if (japanese && !this.#deps.japanese) return err({ code: 'JAPANESE_LOOKUPS_OFF' });
    const result = await this.#fill.execute({ cardId: input.cardId, force: true, chosen: input.matchId });
    const card = await readCard(this.#deps, input.cardId);
    if (result === 'skipped' && japanese && this.#deps.japanese) return err(stillBuilding(this.#deps.japanese.catalog));
    if (result === 'error') return err({ code: 'LOOKUP_FAILED' });
    const pricing = this.#deps.pricing;
    if (pricing?.canPriceNow()) void pricing.updateCard(input.cardId).catch(() => undefined);
    return ok({ result, card });
  }
}
