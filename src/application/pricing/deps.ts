import type { CardRepository } from '#domain/cards/repository.ts';
import type { ActivityLog, Clock, EventPublisher, UnitOfWork } from '../ports.ts';
import type { CardPrices } from './ports.ts';

export interface PriceLinkDeps {
  readonly cards: CardRepository;
  readonly unitOfWork: UnitOfWork;
  readonly events: EventPublisher;
  readonly clock: Clock;
  /** The server log's pricing lines. */
  readonly log: ActivityLog;
  /** Null on a server without automatic prices. */
  readonly prices: CardPrices | null;
}
