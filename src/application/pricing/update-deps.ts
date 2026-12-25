import type { CardRepository } from '#domain/cards/repository.ts';
import type { PriceBlend } from '#domain/pricing/price-method.ts';
import type { PriceRunRepository } from '#domain/pricing/repository.ts';
import type { SettingRepository } from '#domain/settings/repository.ts';
import type { AdminSettingsStore } from '../admin/ports.ts';
import type { FillCardDetails } from '../catalog/fill-card-details.ts';
import type { Scheduler } from '../catalog/ports.ts';
import type { ServerLog } from '../logging.ts';
import type { LedgerPhotos } from '../photos/ports.ts';
import type { Clock, EventPublisher, IdGenerator, UnitOfWork } from '../ports.ts';
import type { CurrentRun } from './current-run.ts';
import type { CardDatabasePrices, CardPictures, ExchangeRates, LedgerNow, PriceChartingPrices, TcgplayerPrices } from './ports.ts';

/** What the price update's use cases need. */
export interface PriceUpdateDeps {
  readonly cards: CardRepository;
  readonly settings: SettingRepository;
  readonly unitOfWork: UnitOfWork;
  readonly events: EventPublisher;
  readonly runs: PriceRunRepository;
  readonly ledger: LedgerNow;
  readonly ledgerPhotos: LedgerPhotos;
  readonly pictures: CardPictures;
  readonly scheduler: Scheduler;
  readonly clock: Clock;
  /** Ids for price entries. */
  readonly ids: IdGenerator;
  readonly log: ServerLog;
  /** Administrators' schedule and price method; overrides `hour` when given. */
  readonly config: AdminSettingsStore | null;
  /** PriceCharting's API; without it, or without its token, PriceCharting isn't asked. */
  readonly pricecharting: PriceChartingPrices | null;
  /** TCGplayer prices and pictures from TCGdex. */
  readonly catalog: CardDatabasePrices | null;
  /** TCGplayer's own catalog (tcgcsv.com), for what TCGdex doesn't have. */
  readonly tcgcsv: TcgplayerPrices | null;
  /** The same for Japanese cards (category 85). */
  readonly tcgcsvJapanese: TcgplayerPrices | null;
  readonly rates: ExchangeRates;
  readonly blend: PriceBlend;
  /** Fills cards' empty details before pricing them. */
  readonly details: Pick<FillCardDetails, 'execute'> | null;
  /** Calendar used for "today" and for the daily run time. */
  readonly timeZone: string;
  /** Hour of the day (0-23) after which the daily run starts. */
  readonly hour: number;
  /** Days of daily automatic price entries to keep; older ones are thinned to one a week. */
  readonly keepDays: number;
  /** Pause between cards. */
  readonly delayMs: number;
  /** How long a run may go without finishing a card before it's flagged as stalled. */
  readonly stallMs: number;
  /** Consecutive failures from one site before the rest of the run stops asking it. */
  readonly breakerAfter: number;
  /** Called after a price update finishes (not a picture update): the price watches are checked then. */
  readonly afterPrices: (() => unknown) | null;
  readonly current: CurrentRun;
}
