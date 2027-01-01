// Composition root: the only code (with main.ts) that knows the concrete classes and wires them
// together. main.ts starts the server with it; tests build apps with it.

import { fileURLToPath } from 'node:url';
import { AccountsHealth } from '#application/accounts/accounts-health.ts';
import { CheckWatches } from '#application/alerts/check-watches.ts';
import type { AlertDeps } from '#application/alerts/deps.ts';
import type { Mailer } from '#application/alerts/ports.ts';
import { ReadAlertSettings } from '#application/alerts/read-alert-settings.ts';
import { RemoveAlertSettings } from '#application/alerts/remove-alert-settings.ts';
import { SaveAlertSettings } from '#application/alerts/save-alert-settings.ts';
import { ChooseProduct } from '#application/pricing/choose-product.ts';
import type { PriceLinkDeps } from '#application/pricing/deps.ts';
import { NoToken, SourceRefused } from '#application/pricing/errors.ts';
import { LinkProduct } from '#application/pricing/link-product.ts';
import { LinkSealedProduct } from '#application/pricing/link-sealed-product.ts';
import type { CardDatabasePrices, CardPrices, ExchangeRates, PriceChartingPrices, TcgplayerPrices } from '#application/pricing/ports.ts';
import { CheckStalledRun } from '#application/pricing/check-stalled-run.ts';
import { CurrentRun } from '#application/pricing/current-run.ts';
import { DailyPriceUpdate } from '#application/pricing/daily-price-update.ts';
import { DismissRunProblem } from '#application/pricing/dismiss-run-problem.ts';
import { ExchangeRate } from '#application/pricing/exchange-rate.ts';
import { InterruptPriceUpdate } from '#application/pricing/interrupt-price-update.ts';
import { CardMatching } from '#application/pricing/match-card.ts';
import { PictureCard } from '#application/pricing/picture-card.ts';
import { PriceCard } from '#application/pricing/price-card.ts';
import { PriceSchedule } from '#application/pricing/price-schedule.ts';
import { PriceSealedItem } from '#application/pricing/price-sealed-item.ts';
import { PriceSources } from '#application/pricing/price-sources.ts';
import { PurgePriceCharting } from '#application/pricing/purge-pricecharting.ts';
import { ReadRunLog } from '#application/pricing/read-run-log.ts';
import { RebuildPastPrices } from '#application/pricing/rebuild-past-prices.ts';
import { RecoverPriceUpdate } from '#application/pricing/recover-price-update.ts';
import { RunPriceUpdate } from '#application/pricing/run-price-update.ts';
import { StartPriceUpdate } from '#application/pricing/start-price-update.ts';
import { StopPriceUpdate } from '#application/pricing/stop-price-update.ts';
import { TodaysPrices } from '#application/pricing/todays-prices.ts';
import type { PriceUpdateDeps } from '#application/pricing/update-deps.ts';
import type { Fields } from '#domain/ledger/document.ts';
import type { PriceBlend } from '#domain/pricing/price-method.ts';
import type { PriceSite } from '#domain/pricing/products.ts';
import type { TcgplayerCard } from '#domain/pricing/tcgplayer-products.ts';
import type { Fetcher } from '#infrastructure/http/get.ts';
import { StoreLedgerNow } from '#infrastructure/json-store/ledger-now.ts';
import { StorePriceRuns } from '#infrastructure/json-store/price-runs.ts';
import { BankOfCanada } from '#infrastructure/pricing/bank-of-canada.ts';
import { CardPictureFiles } from '#infrastructure/pricing/card-picture-files.ts';
import { PagePriceBlend } from '#infrastructure/pricing/page-price-blend.ts';
import { RefreshPrice } from '#application/pricing/refresh-price.ts';
import { SearchProducts } from '#application/pricing/search-products.ts';
import { SendTestAlert } from '#application/alerts/send-test-alert.ts';
import { AdminOverview } from '#application/admin/admin-overview.ts';
import { ChangeCardReaderModel } from '#application/admin/change-card-reader-model.ts';
import { ChangeCardReaderLimit } from '#application/admin/change-card-reader-limit.ts';
import { ChangePriceMethod } from '#application/admin/change-price-method.ts';
import { ChangePriceRounding } from '#application/admin/change-price-rounding.ts';
import { ReadPriceRounding } from '#application/admin/read-price-rounding.ts';
import { ChangePriceSchedule } from '#application/admin/change-price-schedule.ts';
import type { AdminDeps } from '#application/admin/deps.ts';
import { ListProblems } from '#application/admin/list-problems.ts';
import { MarkProblemsSeen } from '#application/admin/mark-problems-seen.ts';
import { OpenLogFile } from '#application/admin/open-log-file.ts';
import { OverviewChecks } from '#application/admin/overview-checks.ts';
import type { AdminSettingsStore, AnthropicAccount, PriceChartingAccount, PriceUpdateSchedule, SecurityWatch, TokenVault } from '#application/admin/ports.ts';
import { ReadPriceSettings } from '#application/admin/read-price-settings.ts';
import { ReadCardReaderSettings } from '#application/admin/read-card-reader-settings.ts';
import { RemoveAnthropicKey } from '#application/admin/remove-anthropic-key.ts';
import { SaveAnthropicKey } from '#application/admin/save-anthropic-key.ts';
import { RemovePriceChartingToken } from '#application/admin/remove-pricecharting-token.ts';
import { ReportPageError } from '#application/admin/report-page-error.ts';
import { SavePriceChartingToken } from '#application/admin/save-pricecharting-token.ts';
import { SearchLogs } from '#application/admin/search-logs.ts';
import { WriteStatusFile } from '#application/admin/write-status-file.ts';
import { Bootstrap } from '#application/accounts/bootstrap.ts';
import { ChangeOwnPassword } from '#application/accounts/change-own-password.ts';
import { ChangeSignInSettings } from '#application/accounts/change-sign-in-settings.ts';
import { CreatePerson } from '#application/accounts/create-person.ts';
import { CreateToken } from '#application/accounts/create-token.ts';
import { DeletePerson } from '#application/accounts/delete-person.ts';
import type { AccountDeps } from '#application/accounts/deps.ts';
import { EndSession } from '#application/accounts/end-session.ts';
import { EnvPasswordWorks } from '#application/accounts/env-password-works.ts';
import { FlushSessions } from '#application/accounts/flush-sessions.ts';
import { IdentifyCaller } from '#application/accounts/identify-caller.ts';
import { IdentifyLocalOwner } from '#application/accounts/identify-local-owner.ts';
import { ListPeople } from '#application/accounts/list-people.ts';
import { ListSessions } from '#application/accounts/list-sessions.ts';
import { ListTokens } from '#application/accounts/list-tokens.ts';
import { RevokeToken } from '#application/accounts/revoke-token.ts';
import { SetPersonPassword } from '#application/accounts/set-person-password.ts';
import { SetUpFirstAdmin } from '#application/accounts/set-up-first-admin.ts';
import { SignIn } from '#application/accounts/sign-in.ts';
import { SignInStatus } from '#application/accounts/sign-in-status.ts';
import { SignOut } from '#application/accounts/sign-out.ts';
import { SignPersonOut } from '#application/accounts/sign-person-out.ts';
import { UpdatePerson } from '#application/accounts/update-person.ts';
import { ChangeRetention } from '#application/backups/change-retention.ts';
import { AutofillCard } from '#application/catalog/autofill-card.ts';
import { BackfillDetails } from '#application/catalog/backfill-details.ts';
import { ChooseMatch } from '#application/catalog/choose-match.ts';
import { CreateMasterSet } from '#application/catalog/create-master-set.ts';
import type { CatalogDeps } from '#application/catalog/deps.ts';
import { FillCardDetails } from '#application/catalog/fill-card-details.ts';
import { FillEveryCard } from '#application/catalog/fill-every-card.ts';
import { ListCardSets } from '#application/catalog/list-card-sets.ts';
import { ListMasterSetSets } from '#application/catalog/list-master-set-sets.ts';
import { ListSealedSets } from '#application/catalog/list-sealed-sets.ts';
import { JapaneseCatalog } from '#application/catalog/japanese-catalog.ts';
import { LookUpCard } from '#application/catalog/look-up-card.ts';
import { ReadCardPhoto } from '#application/catalog/read-card-photo.ts';
import { ShowPhotoReader } from '#application/catalog/show-photo-reader.ts';
import type { CardDatabase, CardPhotoReader, CardPricing, JapaneseIndexStore, PhotoReadCounter, JobLog, SealedIndexStore, TcgplayerCatalog } from '#application/catalog/ports.ts';
import { PreviewMasterSet } from '#application/catalog/preview-master-set.ts';
import { RefreshJapaneseCatalog } from '#application/catalog/refresh-japanese-catalog.ts';
import { SearchAnyCard } from '#application/catalog/search-any-card.ts';
import { SearchCardsInSets } from '#application/catalog/search-cards-in-sets.ts';
import { RefreshSealedIndex } from '#application/catalog/refresh-sealed-index.ts';
import { SealedIndex } from '#application/catalog/sealed-index.ts';
import { SearchAllSealedProducts } from '#application/catalog/search-all-sealed-products.ts';
import { SearchSealedProducts } from '#application/catalog/search-sealed-products.ts';
import { ShowAnyCard } from '#application/catalog/show-any-card.ts';
import { ShowAnyCardDetails } from '#application/catalog/show-any-card-details.ts';
import { WatchNewCards } from '#application/catalog/watch-new-cards.ts';
import { BackupHealth } from '#application/backups/backup-health.ts';
import { DeleteCopy } from '#application/backups/delete-copy.ts';
import type { BackupDeps } from '#application/backups/deps.ts';
import { DownloadCopy } from '#application/backups/download-copy.ts';
import { DownloadFullBackup } from '#application/backups/download-full-backup.ts';
import { Housekeeping } from '#application/backups/housekeeping.ts';
import { ListCopies } from '#application/backups/list-copies.ts';
import { PruneCopies } from '#application/backups/prune-copies.ts';
import { RestoreCopy } from '#application/backups/restore-copy.ts';
import { RestoreFullBackup } from '#application/backups/restore-full-backup.ts';
import { TakeSnapshot } from '#application/backups/take-snapshot.ts';
import { ClearGuestLog } from '#application/guests/clear-guest-log.ts';
import type { GuestDeps } from '#application/guests/deps.ts';
import { EndGuestVisit } from '#application/guests/end-guest-visit.ts';
import { GuestOverview } from '#application/guests/guest-overview.ts';
import { GuestStatus } from '#application/guests/guest-status.ts';
import { IdentifyGuest } from '#application/guests/identify-guest.ts';
import { ListGuestCards } from '#application/guests/list-guest-cards.ts';
import { NewGuestKey } from '#application/guests/new-guest-key.ts';
import { OpenGuestPicture } from '#application/guests/open-guest-picture.ts';
import { ReadGuestViewing } from '#application/guests/read-guest-viewing.ts';
import { SetGuestViewing } from '#application/guests/set-guest-viewing.ts';
import { SignInGuest } from '#application/guests/sign-in-guest.ts';
import { SignOutGuest } from '#application/guests/sign-out-guest.ts';
import { SweepGuests } from '#application/guests/sweep-guests.ts';
import { ArrangeBinder } from '#application/ledger/arrange-binder.ts';
import { ChangePriceEntries } from '#application/ledger/change-price-entries.ts';
import { DeleteBinder } from '#application/ledger/delete-binder.ts';
import { DeleteDocument } from '#application/ledger/delete-document.ts';
import type { LedgerDeps } from '#application/ledger/deps.ts';
import { MergeDocument } from '#application/ledger/merge-document.ts';
import { PlaceCards } from '#application/ledger/place-cards.ts';
import { TakeSoldCardsOutOfBinders } from '#application/ledger/take-sold-cards-out.ts';
import { RecordTrade } from '#application/ledger/record-trade.ts';
import { UndoTrade } from '#application/ledger/undo-trade.ts';
import { PutDocument } from '#application/ledger/put-document.ts';
import { ReadLedger } from '#application/ledger/read-ledger.ts';
import { DeletePhoto } from '#application/photos/delete-photo.ts';
import { OpenPhoto } from '#application/photos/open-photo.ts';
import { UploadPhoto } from '#application/photos/upload-photo.ts';
import type { ServerLog } from '#application/logging.ts';
import type { TrafficMonitor } from '#application/traffic/ports.ts';
import type { ActivityLog, EventPublisher } from '#application/ports.ts';
import type { CardReaderModelId } from '#domain/catalog/card-reader-models.ts';
import type { Category } from '#domain/admin/log.ts';
import { FileAccountStore } from '#infrastructure/accounts/auth-file.ts';
import { AdminFile } from '#infrastructure/admin/admin-file.ts';
import { FileSecret } from '#infrastructure/admin/file-secret.ts';
import { SmtpMailer } from '#infrastructure/alerts/smtp-mailer.ts';
import { TcgdexCardDatabase } from '#infrastructure/catalog/tcgdex.ts';
import { MemoryAlertHistory } from '#infrastructure/memory/alerts.ts';
import { MemoryJapaneseIndexStore, MemorySealedIndexStore } from '#infrastructure/memory/catalog.ts';
import type { PriceCharting } from '#infrastructure/pricing/pricecharting.ts';
import { NodeDiskUsage, NodeRuntime } from '#infrastructure/admin/node-server.ts';
import { FileOffsiteRecord, FileStatusFile } from '#infrastructure/admin/status-files.ts';
import { ScryptHasher } from '#infrastructure/accounts/scrypt-hasher.ts';
import { FileSessionStore } from '#infrastructure/accounts/session-file.ts';
import { FileKeptCopies } from '#infrastructure/backups/file-kept-copies.ts';
import { PageConditionRules } from '#infrastructure/guests/condition-rules.ts';
import { FileGuestDesk } from '#infrastructure/guests/guest-file.ts';
import { QrSvg } from '#infrastructure/guests/qr-svg.ts';
import { StoreCardChanges } from '#infrastructure/json-store/card-changes.ts';
import { StoreCardLookup } from '#infrastructure/json-store/card-lookup.ts';
import { StoreLedgerChanges } from '#infrastructure/json-store/ledger-changes.ts';
import { MemoryFailedSignIns, MemoryFirstRunSetup } from '#infrastructure/memory/accounts.ts';
import { NodeSecrets } from '#infrastructure/node-secrets.ts';
import { StoreLedgerReader } from '#infrastructure/json-store/ledger-reader.ts';
import { StorePriceUpdateRecord } from '#infrastructure/json-store/price-update-record.ts';
import { JsonBinderRepository, JsonCardRepository, JsonSettingRepository } from '#infrastructure/json-store/repositories.ts';
import type { Store } from '#infrastructure/json-store/store.ts';
import { StoreUnitOfWork } from '#infrastructure/json-store/unit-of-work.ts';
import { StoreWholeLedger } from '#infrastructure/json-store/whole-ledger.ts';
import { LocalEventBus } from '#infrastructure/local-event-bus.ts';
import { quietLogger } from '#infrastructure/logging/logger.ts';
import { NodeBase64 } from '#infrastructure/node-base64.ts';
import { FilePhotoStore } from '#infrastructure/photos/file-photo-store.ts';
import type { PhotoFiles } from '#infrastructure/photos/photo-files.ts';
import { NodeScheduler } from '#infrastructure/node-scheduler.ts';
import { PriceEntryIds, RandomHexIds, RandomShortIds } from '#infrastructure/random-ids.ts';
import { SystemClock } from '#infrastructure/system-clock.ts';
import type { OpenTradeDeps } from '#application/open-trades/deps.ts';
import { DiscardOpenTrade } from '#application/open-trades/discard-open-trade.ts';
import { ListOpenTrades } from '#application/open-trades/list-open-trades.ts';
import { SaveOpenTrade } from '#application/open-trades/save-open-trade.ts';
import { FileOpenTradeShelf } from '#infrastructure/open-trades/open-trade-file.ts';
import { LocalOpenTradeNews } from '#infrastructure/open-trades/local-news.ts';
import { accountRoutes } from '#presentation/accounts/routes.ts';
import { adminRoutes } from '#presentation/admin/routes.ts';
import { alertRoutes } from '#presentation/alerts/routes.ts';
import { backupRoutes } from '#presentation/backups/routes.ts';
import { catalogRoutes } from '#presentation/catalog/routes.ts';
import { priceLinkRoutes } from '#presentation/pricing/routes.ts';
import { priceRunRoutes } from '#presentation/pricing/run-routes.ts';
import { GuestCardFeed } from '#presentation/guests/feed.ts';
import { guestRoutes } from '#presentation/guests/routes.ts';
import type { CallerResolver } from '#presentation/http/caller.ts';
import { combine, type Router } from '#presentation/http/router.ts';
import { openTradeRoutes } from '#presentation/open-trades/routes.ts';
import { ledgerRoutes } from '#presentation/ledger/routes.ts';
import { photoRoutes } from '#presentation/photos/routes.ts';
import { UnblockAddress } from '#application/admin/unblock-address.ts';
import { SourceUnavailable } from '#application/catalog/ports.ts';
import { InvalidDoc, SaveFailed } from '#infrastructure/json-store/store.ts';
import { securityRoutes } from '#presentation/admin/security-routes.ts';
import type { TrustProxy } from '#presentation/http/pipeline/client-address.ts';
import { type PipelineRoutes, type RequestContext, requestPipeline } from '#presentation/http/pipeline/pipeline.ts';
import type { Security } from '#presentation/http/pipeline/security.ts';
import type { Failure } from '#presentation/http/respond.ts';
import { liveRoutes } from '#presentation/live/routes.ts';

/** One category of the server log, as the activity log port. */
const activityLog = (log: ServerLog, category: Category): ActivityLog => ({
  info: (message, details) => log.info(category, message, details ? { ...details } : undefined),
  warn: (message, details) => log.warn(category, message, details ? { ...details } : undefined),
});

/** One category of the server log, for work done in the background. */
const jobLog = (log: ServerLog, category: Category): JobLog => ({
  ...activityLog(log, category),
  error: (message, details) => log.error(category, message, details ? { ...details } : undefined),
});

function ledgerDeps(store: Store, activity: ActivityLog, events: LocalEventBus): LedgerDeps {
  const unitOfWork = new StoreUnitOfWork(store);
  return {
    cards: new JsonCardRepository(unitOfWork),
    binders: new JsonBinderRepository(unitOfWork),
    settings: new JsonSettingRepository(unitOfWork),
    reader: new StoreLedgerReader(store),
    clock: new SystemClock(),
    events,
    unitOfWork,
    activity,
  };
}

/**
 * A card's price links: searching for its product, choosing one and pricing it now. `updater` is
 * the daily price update; without one, the routes answer that automatic pricing is off.
 */
export function createPriceLinks(o: { readonly store: Store; readonly updater?: CardPrices | undefined; readonly log: ServerLog; readonly events: LocalEventBus; readonly now: () => Date }) {
  const unitOfWork = new StoreUnitOfWork(o.store);
  const deps: PriceLinkDeps = {
    cards: new JsonCardRepository(unitOfWork),
    unitOfWork,
    events: o.events,
    clock: { now: o.now },
    log: activityLog(o.log, 'pricing'),
    prices: o.updater ?? null,
  };
  const link = new LinkProduct(deps);
  return {
    searchProducts: new SearchProducts(deps),
    chooseProduct: new ChooseProduct(deps, link, new LinkSealedProduct(deps)),
    refreshPrice: new RefreshPrice(deps),
  };
}

/** Housekeeping on the ledger that runs when the server starts. */
export function createLedgerUpkeep(o: { readonly store: Store; readonly log: ServerLog; readonly events: LocalEventBus }) {
  return { takeSoldCardsOut: new TakeSoldCardsOutOfBinders(ledgerDeps(o.store, activityLog(o.log, 'app'), o.events)) };
}

/** The ledger slice over the JSON store, as HTTP routes relative to /api. */
export function composeLedgerRoutes(store: Store, identify: CallerResolver, activity: ActivityLog, events: LocalEventBus, discardOpenTrade?: Pick<DiscardOpenTrade, 'execute'>): Router {
  const deps = ledgerDeps(store, activity, events);
  return ledgerRoutes({
    identify,
    readLedger: new ReadLedger(deps),
    putDocument: new PutDocument(deps),
    mergeDocument: new MergeDocument(deps),
    deleteDocument: new DeleteDocument(deps),
    changePriceEntries: new ChangePriceEntries(deps),
    arrangeBinder: new ArrangeBinder(deps),
    deleteBinder: new DeleteBinder(deps),
    placeCards: new PlaceCards(deps),
    recordTrade: new RecordTrade(deps),
    undoTrade: new UndoTrade(deps),
    discardOpenTrade,
  });
}

export interface CreateBackupsOptions {
  readonly store: Store;
  readonly assets: PhotoFiles;
  readonly config?: AdminSettingsStore | undefined;
  readonly log?: ServerLog | undefined;
  readonly now?: (() => Date) | undefined;
}

/** Photos, full backups and the ledger's kept copies, over the files in the data directory. */
export function createBackups(o: CreateBackupsOptions) {
  const config = o.config ?? new AdminFile(o.store.dataDir);
  const log = o.log ?? quietLogger();
  const now = o.now ?? (() => new Date());
  const ledger = new StoreWholeLedger(o.store);
  const deps: BackupDeps = {
    photos: new FilePhotoStore(o.assets),
    ledgerPhotos: ledger,
    copies: new FileKeptCopies(o.store.backupDir, o.store.file),
    ledger,
    settings: {
      retention: () => config.get().backups,
      setRetention: (retention) => void config.set({ backups: { ...retention } }),
      lastFullBackupAt: () => config.get().lastFullBackupAt,
      noteFullBackup: (at) => void config.set({ lastFullBackupAt: at.toISOString() }),
    },
    clock: { now },
    base64: new NodeBase64(),
    log: activityLog(log, 'backup'),
    adminLog: activityLog(log, 'admin'),
  };
  const prune = new PruneCopies(deps);
  return {
    uploadPhoto: new UploadPhoto({ photos: deps.photos, ids: new RandomHexIds() }),
    deletePhoto: new DeletePhoto(deps),
    openPhoto: new OpenPhoto(deps),
    downloadFullBackup: new DownloadFullBackup(deps),
    restoreFullBackup: new RestoreFullBackup(deps),
    listCopies: new ListCopies(deps),
    changeRetention: new ChangeRetention({ ...deps, prune }),
    takeSnapshot: new TakeSnapshot({ ...deps, prune }),
    downloadCopy: new DownloadCopy(deps),
    restoreCopy: new RestoreCopy(deps),
    deleteCopy: new DeleteCopy(deps),
    pruneCopies: prune,
    health: new BackupHealth(deps),
    housekeeping: new Housekeeping({ ...deps, prune }),
  };
}

export type Backups = ReturnType<typeof createBackups>;

export interface CreateAccountsOptions {
  readonly dataDir: string;
  readonly log?: ServerLog | undefined;
  readonly now?: (() => Date) | undefined;
}

/**
 * People, sign-in and API tokens, over auth.json and sessions.json in the data directory. Throws
 * when auth.json is damaged: the server stops rather than start with nobody.
 */
export function createAccounts(o: CreateAccountsOptions) {
  const log = o.log ?? quietLogger();
  const deps: AccountDeps = {
    accounts: new FileAccountStore(o.dataDir),
    sessions: new FileSessionStore(o.dataDir, (message) => log.error('auth', message)),
    failures: new MemoryFailedSignIns(),
    setup: new MemoryFirstRunSetup(),
    hasher: new ScryptHasher(),
    secrets: new NodeSecrets(),
    clock: { now: o.now ?? (() => new Date()) },
    authLog: activityLog(log, 'auth'),
    adminLog: activityLog(log, 'admin'),
    securityLog: activityLog(log, 'security'),
  };
  return {
    bootstrap: new Bootstrap(deps),
    identifyCaller: new IdentifyCaller(deps),
    status: new SignInStatus(deps),
    signIn: new SignIn(deps),
    changeOwnPassword: new ChangeOwnPassword(deps),
    setUpFirstAdmin: new SetUpFirstAdmin(deps),
    signOut: new SignOut(deps),
    listPeople: new ListPeople(deps),
    createPerson: new CreatePerson(deps),
    updatePerson: new UpdatePerson(deps),
    setPersonPassword: new SetPersonPassword(deps),
    signPersonOut: new SignPersonOut(deps),
    deletePerson: new DeletePerson(deps),
    changeSettings: new ChangeSignInSettings(deps),
    listSessions: new ListSessions(deps),
    endSession: new EndSession(deps),
    listTokens: new ListTokens(deps),
    createToken: new CreateToken(deps),
    revokeToken: new RevokeToken(deps),
    health: new AccountsHealth(deps),
    envPasswordWorks: new EnvPasswordWorks(deps),
    flushSessions: new FlushSessions(deps),
  };
}

export type Accounts = ReturnType<typeof createAccounts>;

export interface CreateGuestsOptions {
  readonly store: Store;
  readonly assets: PhotoFiles;
  readonly log?: ServerLog | undefined;
  readonly now?: (() => Date) | undefined;
}

/** Guests from the QR code, over guests.json in the data directory (signed-in guests in memory). */
export function createGuests(o: CreateGuestsOptions) {
  const log = o.log ?? quietLogger();
  const now = o.now ?? (() => new Date());
  const secrets = new NodeSecrets();
  const deps: GuestDeps = {
    desk: new FileGuestDesk({ dataDir: o.store.dataDir, now, newKey: () => secrets.guestKey(), onDamaged: (message) => log.error('app', message) }),
    ledger: new StoreLedgerReader(o.store),
    cards: new StoreCardLookup(o.store),
    photos: new FilePhotoStore(o.assets),
    condition: new PageConditionRules(),
    qr: new QrSvg(),
    secrets,
    base64: new NodeBase64(),
    clock: { now },
    authLog: activityLog(log, 'auth'),
    adminLog: activityLog(log, 'admin'),
  };
  const listCards = new ListGuestCards(deps);
  return {
    viewing: new ReadGuestViewing(deps),
    status: new GuestStatus(deps),
    signIn: new SignInGuest(deps),
    identify: new IdentifyGuest(deps),
    signOut: new SignOutGuest(deps),
    listCards,
    openPicture: new OpenGuestPicture(deps),
    overview: new GuestOverview(deps),
    setViewing: new SetGuestViewing(deps),
    newKey: new NewGuestKey(deps),
    endVisit: new EndGuestVisit(deps),
    clearLog: new ClearGuestLog(deps),
    sweep: new SweepGuests(deps),
    feed: new GuestCardFeed(() => listCards.execute(), new StoreLedgerChanges(o.store)),
  };
}

export type Guests = ReturnType<typeof createGuests>;

export interface CreateOpenTradesOptions {
  readonly dataDir: string;
  readonly log?: ServerLog | undefined;
  readonly now?: (() => Date) | undefined;
}

/** Open trades over open-trades.json in the data directory. */
export function createOpenTrades(o: CreateOpenTradesOptions) {
  const log = o.log ?? quietLogger();
  const deps: OpenTradeDeps = {
    shelf: new FileOpenTradeShelf({ dataDir: o.dataDir, onDamaged: (message) => log.error('app', message) }),
    news: new LocalOpenTradeNews(),
    clock: { now: o.now ?? (() => new Date()) },
    activity: activityLog(log, 'app'),
  };
  return { list: new ListOpenTrades(deps), save: new SaveOpenTrade(deps), discard: new DiscardOpenTrade(deps), news: deps.news };
}

export type OpenTrades = ReturnType<typeof createOpenTrades>;

/** The daily price update as new cards and chosen matches use it; read when used, as it may be made after them. */
const cardPricing = (updater: () => PriceUpdater | undefined): CardPricing => ({
  canPriceNow: () => {
    const u = updater();
    return !!u && u.schedule().enabled && !u.running;
  },
  updateCard: async (id) => {
    const u = updater();
    return u ? u.updateCard(id) : 'off';
  },
});

export interface UpdaterOptions {
  readonly store: Store;
  readonly assets: PhotoFiles;
  readonly fetcher?: Fetcher | undefined;
  readonly now?: (() => Date) | undefined;
  /** Calendar used for "today" and for the daily run time. */
  readonly timeZone?: string | undefined;
  /** Hour of the day (0-23, in timeZone) after which the daily run starts. */
  readonly hour?: number | undefined;
  /** Days of daily automatic price entries to keep; older ones are thinned to one a week. */
  readonly keepDays?: number | undefined;
  /** Pause between cards (each source also keeps its own pace). */
  readonly delayMs?: number | undefined;
  readonly log?: ServerLog | undefined;
  /** Administrators' schedule (on/off and hour); overrides `hour` when given. */
  readonly config?: AdminSettingsStore | undefined;
  /** Consecutive failures from one site before the rest of the run stops asking it. */
  readonly breakerAfter?: number | undefined;
  /** Fills cards' empty set, set code, rarity, illustrator and release date before pricing them. */
  readonly details?: Pick<FillCardDetails, 'execute'> | undefined;
  /** TCGplayer prices and pictures from TCGdex. */
  readonly catalog?: CardDatabasePrices | undefined;
  /** TCGplayer's own catalog (tcgcsv.com), for what TCGdex doesn't have. */
  readonly tcgcsv?: TcgplayerPrices | undefined;
  /** The same for Japanese cards (category 85); without it Japanese cards get nothing from TCGplayer's catalog. */
  readonly tcgcsvJapanese?: TcgplayerPrices | undefined;
  /** PriceCharting's API; without it, or without its token, PriceCharting isn't asked. */
  readonly pricecharting?: PriceChartingPrices | undefined;
  /** The exchange rate; the Bank of Canada's when not given. */
  readonly rates?: ExchangeRates | undefined;
  /** How the sources' prices become the day's; public/blend.js when not given. */
  readonly blend?: PriceBlend | undefined;
  /** How long a run may go without finishing a card before it's flagged as stalled. */
  readonly stallMs?: number | undefined;
  /** Called after a price update finishes (not a picture update): the price watches are checked then. */
  readonly afterPrices?: (() => unknown) | undefined;
  readonly events?: EventPublisher | undefined;
}

/** The daily price and picture update over the store, the photos and the price sources. */
export function createPriceUpdater(o: UpdaterOptions) {
  const fetcher = o.fetcher ?? fetch;
  const now = o.now ?? (() => new Date());
  const unitOfWork = new StoreUnitOfWork(o.store);
  const current = new CurrentRun();
  const deps: PriceUpdateDeps = {
    cards: new JsonCardRepository(unitOfWork),
    settings: new JsonSettingRepository(unitOfWork),
    unitOfWork,
    events: o.events ?? new LocalEventBus(),
    runs: new StorePriceRuns(o.store),
    ledger: new StoreLedgerNow(o.store),
    ledgerPhotos: new StoreWholeLedger(o.store),
    pictures: new CardPictureFiles(o.assets, fetcher),
    scheduler: new NodeScheduler(),
    clock: { now },
    ids: new PriceEntryIds(),
    log: o.log ?? quietLogger(),
    config: o.config ?? null,
    pricecharting: o.pricecharting ?? null,
    catalog: o.catalog ?? null,
    tcgcsv: o.tcgcsv ?? null,
    tcgcsvJapanese: o.tcgcsvJapanese ?? null,
    rates: o.rates ?? new BankOfCanada(fetcher),
    blend: o.blend ?? new PagePriceBlend(),
    details: o.details ?? null,
    timeZone: o.timeZone ?? 'America/Vancouver',
    hour: o.hour ?? 5,
    keepDays: o.keepDays ?? 30,
    // A short breath between cards: each source keeps its own pace (PriceCharting 1.25 s between
    // calls, tcgcsv.com ¼ s), and the price guide spares most PriceCharting calls.
    delayMs: o.delayMs ?? 1000,
    stallMs: o.stallMs ?? 10 * 60_000,
    breakerAfter: o.breakerAfter ?? 5,
    afterPrices: o.afterPrices ?? null,
    current,
  };
  const sources = new PriceSources(deps);
  const schedule = new PriceSchedule(deps);
  const exchange = new ExchangeRate(deps);
  const matching = new CardMatching(deps, sources);
  const pictures = new PictureCard(deps, sources);
  const sealed = new PriceSealedItem(deps, sources, schedule, pictures);
  const priceCard = new PriceCard(deps, sources, schedule, matching, pictures, sealed);
  const checkStalled = new CheckStalledRun(deps);
  const run = new RunPriceUpdate(deps, { sources, schedule, exchange, priceCard, pictures, checkStalled });
  const updater = {
    deps,
    updateCard: (id: string, rate?: number) => priceCard.updateCard(id, rate),
    pricesChanged: () => schedule.pricesChanged(),
    searchPriceCharting: (q: string) => sources.searchPriceCharting(q),
    databaseQuote: (card: Fields) => sources.databaseQuote(card),
    lookupProducts: (q: string) => sources.lookupProducts(q),
    lookupTcgplayer: (card: TcgplayerCard, productId: string | null) => sources.lookupTcgplayer(card, productId),
    savedRates: () => ({ usd: exchange.savedRate().rate }),
    priceMethod: () => schedule.priceMethod(),
    schedule: () => schedule.schedule(),
    noteToken: () => schedule.noteToken(),
    siteOut: (site: PriceSite) => sources.siteOut(site),
    today: (at?: Date) => schedule.today(at),
    get running() {
      return current.running;
    },
    runs: {
      run,
      stop: new StopPriceUpdate(deps),
      dismiss: new DismissRunProblem(deps),
      recover: new RecoverPriceUpdate(deps),
      interrupt: new InterruptPriceUpdate(deps),
      checkStalled,
      // Looked up when it's called, so whatever stands in for schedule() is what's asked.
      daily: new DailyPriceUpdate(deps, run, (): PriceUpdateSchedule => updater.schedule()),
    },
  };
  return updater;
}

export type PriceUpdater = ReturnType<typeof createPriceUpdater>;

/** Today's prices for any card, with the update's sources when there is one. */
const todays = (updater: PriceUpdater | undefined) => new TodaysPrices(new PagePriceBlend(), updater);

export interface CreateCardLookupsOptions {
  readonly store: Store;
  /** The card database (TCGdex). */
  readonly database: CardDatabase;
  /** TCGplayer's own catalog (tcgcsv.com), which master sets are checked against. */
  readonly tcgcsv?: TcgplayerCatalog | undefined;
  /** TCGplayer's Japanese catalog (category 85); without it there are no Japanese lookups. */
  readonly tcgcsvJapanese?: TcgplayerCatalog | undefined;
  /** TCGdex's Japanese catalog, for Japanese cards' illustrators (made if omitted). */
  readonly japaneseDatabase?: CardDatabase | undefined;
  /** Where the Japanese card index is kept (in memory if omitted). */
  readonly japaneseIndex?: JapaneseIndexStore | undefined;
  /** Where the sealed product indexes are kept (in memory if omitted). */
  readonly sealedIndex?: ((language: 'en' | 'ja') => SealedIndexStore) | undefined;
  /**
   * The daily price update, which prices new cards and any card looked up; read when it's used, as
   * the update is made after these (it fills cards' details with them).
   */
  readonly updater?: (() => PriceUpdater | undefined) | undefined;
  readonly log?: ServerLog | undefined;
  readonly events?: EventPublisher | undefined;
  readonly now?: (() => Date) | undefined;
  /** Pause between cards filled in one after another. */
  readonly delayMs?: number | undefined;
  /** How long after the watch on new cards starts to look up cards checked before an update (null: don't). */
  readonly backfillAfterMs?: number | null | undefined;
}

/**
 * Card details from the card database (looking a card up, choosing a match, filling one card or
 * every card in), new cards filling themselves in, Find a card → Any card, and master sets.
 */
export function createCardLookups(o: CreateCardLookupsOptions) {
  const log = o.log ?? quietLogger();
  const updater = o.updater ?? (() => undefined);
  const unitOfWork = new StoreUnitOfWork(o.store);
  const deps: CatalogDeps = {
    database: o.database,
    tcgplayer: o.tcgcsv ?? null,
    pricing: cardPricing(updater),
    anyCardPricing: { price: (card) => todays(updater()).price(card), warm: (card) => todays(updater()).warm(card), rates: () => todays(updater()).rates() },
    japanese: o.tcgcsvJapanese ? { tcgplayer: o.tcgcsvJapanese, database: o.japaneseDatabase ?? new TcgdexCardDatabase({ language: 'ja' }), catalog: new JapaneseCatalog(), store: o.japaneseIndex ?? new MemoryJapaneseIndexStore() } : null,
    sealedIndexes: {
      en: o.tcgcsv ? { tcgplayer: o.tcgcsv, index: new SealedIndex(), store: o.sealedIndex?.('en') ?? new MemorySealedIndexStore() } : null,
      ja: o.tcgcsvJapanese ? { tcgplayer: o.tcgcsvJapanese, index: new SealedIndex(), store: o.sealedIndex?.('ja') ?? new MemorySealedIndexStore() } : null,
    },
    cards: new JsonCardRepository(unitOfWork),
    binders: new JsonBinderRepository(unitOfWork),
    settings: new JsonSettingRepository(unitOfWork),
    changes: new StoreCardChanges(o.store),
    unitOfWork,
    events: o.events ?? new LocalEventBus(),
    clock: { now: o.now ?? (() => new Date()) },
    ids: new RandomShortIds(),
    scheduler: new NodeScheduler(),
    log: jobLog(log, 'pricing'),
    activity: activityLog(log, 'app'),
    delayMs: o.delayMs ?? 1500,
  };
  const fillCard = new FillCardDetails(deps);
  const fillEveryCard = new FillEveryCard({ ...deps, fillCard });
  const backfill = new BackfillDetails({ ...deps, fillEvery: fillEveryCard });
  const autofillCard = new AutofillCard({ ...deps, fillCard });
  const watchNewCards = new WatchNewCards({ ...deps, autofill: autofillCard, backfill }, { backfillAfterMs: o.backfillAfterMs === undefined ? 60_000 : o.backfillAfterMs });
  const refreshJapaneseCatalog = new RefreshJapaneseCatalog({ ...deps, afterFirstBuild: () => void backfill.execute().catch(() => undefined) });
  const refreshSealedIndexes = (['en', 'ja'] as const).filter((l) => deps.sealedIndexes[l]).map((language) => new RefreshSealedIndex({ ...deps, language }));
  return {
    lookUpCard: new LookUpCard(deps),
    fillCard,
    chooseMatch: new ChooseMatch({ ...deps, fillCard }),
    fillEveryCard,
    backfill,
    autofillCard,
    watchNewCards,
    /** Builds and refreshes the Japanese card index; started by main.ts. */
    refreshJapaneseCatalog,
    /** Build and refresh the sealed product indexes; started by main.ts. */
    refreshSealedIndexes,
    searchAnyCard: new SearchAnyCard(deps),
    searchCardsInSets: new SearchCardsInSets(deps),
    listCardSets: new ListCardSets(deps),
    showAnyCard: new ShowAnyCard(deps),
    showAnyCardDetails: new ShowAnyCardDetails(deps),
    listMasterSetSets: new ListMasterSetSets(deps),
    previewMasterSet: new PreviewMasterSet(deps),
    createMasterSet: new CreateMasterSet(deps),
    listSealedSets: new ListSealedSets(deps),
    searchSealedProducts: new SearchSealedProducts(deps),
    searchAllSealedProducts: new SearchAllSealedProducts(deps),
    /** The server is stopping: no further cards are filled in, by the watch or by Fill in missing details. */
    stop: () => {
      watchNewCards.stop();
      fillEveryCard.stop();
      refreshJapaneseCatalog.stop();
      for (const r of refreshSealedIndexes) r.stop();
    },
  };
}

export type CardLookups = ReturnType<typeof createCardLookups>;

/** Rate limits and blocks, summed up for the overview's checks; off without them. */
const securityWatch = (security: Security | undefined): SecurityWatch => ({
  summary: () => {
    const s = security?.summary();
    return { enabled: !!security, bans: s?.bans.length ?? 0, limited: s?.stats.limited ?? 0, blocked: s?.stats.blocked ?? 0, allowlist: s?.allowlist.length ?? 0 };
  },
});

/** PriceCharting's API client as Administration's port: a token it refuses, or a call that failed. */
const priceChartingAccount = (api: PriceCharting): PriceChartingAccount => ({
  check: async (token) => {
    try {
      await api.check(token);
      return { outcome: 'accepted' };
    } catch (error) {
      if (error instanceof SourceRefused || error instanceof NoToken) return { outcome: 'refused' };
      return { outcome: 'failed', message: error instanceof Error ? error.message : String(error) };
    }
  },
  forget: () => api.forget(),
  usage: () => api.usageNow(),
});

export interface CreateAdminOptions {
  readonly store: Store;
  readonly assets: PhotoFiles;
  readonly config: AdminSettingsStore;
  readonly log: ServerLog;
  readonly now: () => Date;
  readonly backups: Backups;
  readonly accounts?: Accounts | undefined;
  /** BINDER_PASSWORD, for the check that it no longer opens the admin account. */
  readonly envPassword?: string | undefined;
  readonly security?: Security | undefined;
  readonly updater?: PriceUpdater | undefined;
  readonly pricecharting?: { readonly token: TokenVault; readonly api: PriceCharting } | undefined;
  readonly cardReader?: CardReaderOptions | undefined;
}

/** Reading scanned cards with Claude: the Anthropic API key, the API client, today's count of readings, the model and the server's default daily limit. */
export interface CardReaderOptions {
  readonly key: TokenVault;
  readonly api: CardPhotoReader & AnthropicAccount;
  readonly counter: PhotoReadCounter;
  /** CARD_READER_MODEL: the model until an administrator saves one under Administration → Scan. */
  readonly defaultModel: CardReaderModelId;
  /** CARD_READER_DAILY_LIMIT: the daily limit until an administrator saves one under Administration → Scan. */
  readonly defaultLimit: number;
}

/** Reading a scanned card's photo with Claude, as the Scan routes use it. */
function createCardPhotoReader(o: CardReaderOptions, config: AdminSettingsStore, log: ServerLog, now: () => Date) {
  const deps = { key: o.key, reader: o.api, counter: o.counter, clock: { now }, log: activityLog(log, 'app'), settings: config, defaultLimit: o.defaultLimit, defaultModel: o.defaultModel };
  return { read: new ReadCardPhoto(deps), show: new ShowPhotoReader(deps) };
}

/** Administration's overview, price settings and PriceCharting token, problems, logs and status file, and the pages' error reports. */
export function createAdmin(o: CreateAdminOptions) {
  const deps: AdminDeps = {
    settings: o.config,
    log: o.log,
    clock: { now: o.now },
    disk: new NodeDiskUsage(o.store.dataDir),
    statusFile: new FileStatusFile(o.store.dataDir),
    offsite: new FileOffsiteRecord(o.store.dataDir),
    runtime: new NodeRuntime(),
    ledger: new StoreLedgerReader(o.store),
    photos: new FilePhotoStore(o.assets),
    backups: o.backups.health,
    accounts: o.accounts ? { health: o.accounts.health, envPasswordWorks: o.accounts.envPasswordWorks, envPassword: o.envPassword } : null,
    security: securityWatch(o.security),
    prices: o.updater ?? null,
    priceRecord: new StorePriceUpdateRecord(o.store),
    pricecharting: o.pricecharting ? { token: o.pricecharting.token, account: priceChartingAccount(o.pricecharting.api) } : null,
    cardReader: o.cardReader ? { key: o.cardReader.key, account: o.cardReader.api, counter: o.cardReader.counter, defaultModel: o.cardReader.defaultModel, defaultLimit: o.cardReader.defaultLimit } : null,
  };
  const checks = new OverviewChecks(deps);
  return {
    overview: new AdminOverview({ ...deps, checks }),
    writeStatusFile: new WriteStatusFile({ ...deps, checks }),
    readPriceSettings: new ReadPriceSettings(deps),
    changePriceSchedule: new ChangePriceSchedule(deps),
    changePriceMethod: new ChangePriceMethod(deps),
    readPriceRounding: new ReadPriceRounding(deps),
    changePriceRounding: new ChangePriceRounding(deps),
    savePriceChartingToken: new SavePriceChartingToken(deps),
    removePriceChartingToken: new RemovePriceChartingToken(deps),
    readCardReaderSettings: new ReadCardReaderSettings(deps),
    changeCardReaderLimit: new ChangeCardReaderLimit(deps),
    changeCardReaderModel: new ChangeCardReaderModel(deps),
    saveAnthropicKey: new SaveAnthropicKey(deps),
    removeAnthropicKey: new RemoveAnthropicKey(deps),
    listProblems: new ListProblems(deps),
    markProblemsSeen: new MarkProblemsSeen(deps),
    searchLogs: new SearchLogs(deps),
    openLogFile: new OpenLogFile(deps),
    reportPageError: new ReportPageError(deps),
  };
}

export type Admin = ReturnType<typeof createAdmin>;

export interface CreateAlertsOptions {
  readonly store: Store;
  readonly config: AdminSettingsStore;
  /** The Gmail app password (a file of its own in SECRETS_DIR). */
  readonly password: TokenVault;
  /** Gmail's SMTP server if omitted. */
  readonly mailer?: Mailer | undefined;
  readonly log?: ServerLog | undefined;
  readonly events?: EventPublisher | undefined;
  readonly now?: (() => Date) | undefined;
}

/** Price watches checked against cards' values, and the buy and sell alert emails they send. */
export function createAlerts(o: CreateAlertsOptions) {
  const unitOfWork = new StoreUnitOfWork(o.store);
  const deps: AlertDeps = {
    settings: o.config,
    password: o.password,
    mailer: o.mailer ?? new SmtpMailer(),
    history: new MemoryAlertHistory(),
    ledger: new StoreLedgerReader(o.store),
    cards: new JsonCardRepository(unitOfWork),
    condition: new PageConditionRules(),
    unitOfWork,
    events: o.events ?? new LocalEventBus(),
    clock: { now: o.now ?? (() => new Date()) },
    log: o.log ?? quietLogger(),
  };
  return {
    checkWatches: new CheckWatches(deps),
    readAlertSettings: new ReadAlertSettings(deps),
    saveAlertSettings: new SaveAlertSettings(deps),
    removeAlertSettings: new RemoveAlertSettings(deps),
    sendTestAlert: new SendTestAlert(deps),
  };
}

export type Alerts = ReturnType<typeof createAlerts>;

export interface CreateAppOptions {
  readonly store: Store;
  /** The pages, styles and scripts. Defaults to ./public. */
  readonly publicDir?: string | undefined;
  /** How many reverse proxies to trust (TRUST_PROXY); none when not given. */
  readonly trustProxy?: TrustProxy;
  /** Rate limits and blocks; off when not given. */
  readonly security?: Security | undefined;
  /** The server's monthly traffic limit (TRAFFIC_DIR); no cutoff without it. */
  readonly traffic?: TrafficMonitor | undefined;
  readonly log?: ServerLog | undefined;
  /** Daily price and image updates; the update's routes answer that pricing is off without one. */
  readonly updater?: PriceUpdater | undefined;
  /** The clock for the price update's log (tests set it; defaults to the real time). */
  readonly now?: (() => Date) | undefined;
  /** PriceCharting's API token (its own secret file, outside the data that's backed up) and its client. */
  readonly pricecharting?: { readonly token: TokenVault; readonly api: PriceCharting } | undefined;
  /** Card photos (backups, the overview and the guest page use them). */
  readonly assets: PhotoFiles;
  /** Photos and backups; made from the store, photos and settings if omitted. */
  readonly backups?: Backups | undefined;
  /** People and sign-in. Without them everything is open (only for running on your own computer). */
  readonly accounts?: Accounts | undefined;
  /** Guests looking through the cards listed for sale; the guest routes are absent without them. */
  readonly guests?: Guests | undefined;
  /** Where published domain events go; a private bus if omitted. */
  readonly events?: LocalEventBus | undefined;
  /** The settings only administrators change (admin.json in the data directory if omitted). */
  readonly config?: AdminSettingsStore | undefined;
  /** BINDER_PASSWORD, for the check that it no longer opens the admin account. */
  readonly envPassword?: string | undefined;
  /** Claude reading scanned cards' photos; without it Scan never sends a photo anywhere. */
  readonly cardReader?: CardReaderOptions | undefined;
  /** Card details, Any card and master sets; made from `cardDatabase` if omitted. */
  readonly cardLookups?: CardLookups | undefined;
  /** The card database (TCGdex); without it (CARD_LOOKUPS=off) the lookup routes answer 503. */
  readonly cardDatabase?: CardDatabase | undefined;
  /** TCGplayer's own catalog (tcgcsv.com), which master sets are checked against. */
  readonly tcgcsv?: TcgplayerCatalog | undefined;
  /** TCGplayer's Japanese catalog (category 85), for Japanese lookups. */
  readonly tcgcsvJapanese?: TcgplayerCatalog | undefined;
  /** Price watches and alert emails; made with the app password in <data>/secrets if omitted. */
  readonly alerts?: Alerts | undefined;
  /** Open trades; made over open-trades.json in the data directory if omitted. */
  readonly openTrades?: OpenTrades | undefined;
}

/** The price update's routes' use cases, logging to the app's log. */
function composePriceRuns(o: {
  readonly store: Store;
  readonly updater: PriceUpdater | undefined;
  readonly pricecharting: { readonly token: TokenVault; readonly api: PriceCharting } | undefined;
  readonly backups: Backups;
  readonly log: ServerLog;
  readonly now: () => Date;
}) {
  const { updater, pricecharting: pc, log, backups } = o;
  // Something standing in for the update (a test) may price cards without running updates.
  const engine = updater?.runs ? updater : undefined;
  const deps = engine && { ...engine.deps, log };
  const keepCopy = async (actor: string) => (await backups.takeSnapshot.execute({ actor, label: 'before rebuilding daily prices' })).name;
  return {
    updates: engine
      ? {
          start: new StartPriceUpdate({ run: engine.runs.run, current: engine.deps.current, log }),
          stop: engine.runs.stop,
          dismiss: new DismissRunProblem({ runs: engine.deps.runs, log }),
        }
      : null,
    readRunLog: new ReadRunLog({ runs: engine?.deps.runs ?? new StorePriceRuns(o.store), log, clock: { now: o.now } }),
    rebuild: deps ? new RebuildPastPrices({ ...deps, keepCopy }) : null,
    purge:
      deps && pc
        ? { purge: new PurgePriceCharting({ ...deps, priceChartingToken: pc.token, priceChartingAccount: priceChartingAccount(pc.api) }), tokenState: () => pc.token.info() }
        : null,
  };
}

/** Errors the adapters throw that mean something, as answers. */
function describeError(error: unknown): Failure | null {
  if (error instanceof InvalidDoc) return { status: 400, code: 'invalid_argument', message: error.message };
  if (error instanceof SourceUnavailable) return { status: 502, code: 'upstream_error', message: error.message };
  // The disk is full or can't be written: nothing was changed, and it shows in the problems banner.
  if (error instanceof SaveFailed) return { status: 503, code: 'save_failed', message: error.message };
  return null;
}

/** The whole app, as a `node:http` request listener (main.ts serves it; tests call it). */
export function createApp(options: CreateAppOptions) {
  const { events = new LocalEventBus(), accounts, guests, config: given, envPassword, cardLookups: givenLookups, cardDatabase, tcgcsv, tcgcsvJapanese, alerts: givenAlerts, openTrades: givenOpenTrades, cardReader, updater, pricecharting, now: givenNow, backups: givenBackups, publicDir, trustProxy, security, traffic } = options;
  const log = options.log ?? quietLogger();
  const config = given ?? new AdminFile(options.store.dataDir);
  const now = givenNow ?? (() => new Date());
  const backups = givenBackups ?? createBackups({ store: options.store, assets: options.assets, config, log, now });
  const lookups = givenLookups ?? (cardDatabase ? createCardLookups({ store: options.store, database: cardDatabase, tcgcsv, tcgcsvJapanese, updater: () => updater, log, events, now }) : null);
  const alerts = givenAlerts ?? createAlerts({ store: options.store, config, password: new FileSecret(`${options.store.dataDir}/secrets`, 'gmail-app-password'), log, events, now });
  const openTrades = givenOpenTrades ?? createOpenTrades({ dataDir: options.store.dataDir, log, now });
  const admin = createAdmin({ store: options.store, assets: options.assets, config, log, now, backups, accounts, envPassword, security, updater: updater, pricecharting: options.pricecharting, cardReader });
  // Reading photos goes with the card lookups: without them (CARD_LOOKUPS=off) there's nothing to search afterwards.
  const photoReader = cardReader && lookups ? createCardPhotoReader(cardReader, config, log, now) : null;
  const priceLinks = createPriceLinks({ store: options.store, updater: updater, log, events, now });
  const priceRuns = composePriceRuns({ store: options.store, updater, pricecharting, backups, log, now });
  const identifyCaller = accounts?.identifyCaller ?? new IdentifyLocalOwner();
  const unblockAddress = new UnblockAddress({ blocks: security ?? null, log });
  const routes = (c: RequestContext): PipelineRoutes => {
    const photos = photoRoutes({ identify: c.identify, ...backups });
    return {
      api: combine(
        accountRoutes({ identify: c.identity, client: c.client, accounts: accounts ?? null }),
        guestRoutes({ identify: c.identify, guest: c.guest, client: c.client, streams: c.streams, guests: guests ?? null }),
        composeLedgerRoutes(options.store, c.identify, activityLog(log, 'app'), events, openTrades.discard),
        openTradeRoutes({ identify: c.identify, ...openTrades }),
        photos.api,
        backupRoutes({ identify: c.identify, ...backups }),
        adminRoutes({ identify: c.identify, identity: c.identity, client: c.client, guest: guests ? c.guest : null, trustsProxy: !!trustProxy, ...admin }),
        catalogRoutes({ identify: c.identify, catalog: lookups, photoReader }),
        alertRoutes({ identify: c.identify, ...alerts }),
        priceLinkRoutes({ identify: c.identify, ...priceLinks }),
        priceRunRoutes({ identify: c.identify, ...priceRuns }),
        liveRoutes({ identify: c.identify, streams: c.streams, ledger: options.store, openTrades: openTrades.news, identifyCaller }),
        securityRoutes({ identify: c.identify, security: security ?? null, searchLogs: admin.searchLogs, unblockAddress }),
      ),
      root: photos.root,
    };
  };
  const handler = requestPipeline({
    routes,
    identifyCaller,
    identifyGuest: guests?.identify ?? null,
    security,
    traffic,
    trustProxy,
    publicDir: publicDir ?? fileURLToPath(new URL('../public', import.meta.url)),
    log,
    describeError,
  });
  // status.txt for the server's nightly job (main.ts writes it every five minutes).
  return Object.assign(handler, { writeStatusFile: () => admin.writeStatusFile.execute() });
}
