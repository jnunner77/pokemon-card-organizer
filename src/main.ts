// Starts the binder server. Configuration comes from the environment (see deploy/README.md).

import http from 'node:http';
import path from 'node:path';
import { safely } from '#application/safely.ts';
import { AdminFile } from '#infrastructure/admin/admin-file.ts';
import { JapaneseIndexFile } from '#infrastructure/catalog/japanese-index-file.ts';
import { SealedIndexFile } from '#infrastructure/catalog/sealed-index-file.ts';
import { TcgdexCardDatabase } from '#infrastructure/catalog/tcgdex.ts';
import { FileSecret } from '#infrastructure/admin/file-secret.ts';
import { LocalEventBus } from '#infrastructure/local-event-bus.ts';
import { Logger } from '#infrastructure/logging/logger.ts';
import { Store } from '#infrastructure/json-store/store.ts';
import { NodeScheduler } from '#infrastructure/node-scheduler.ts';
import { PhotoFiles } from '#infrastructure/photos/photo-files.ts';
import { FileTrafficMonitor } from '#infrastructure/traffic/traffic-file.ts';
import { TcgplayerProducts } from '#application/pricing/tcgplayer-products.ts';
import { TcgCsvClient, TCGCSV_JAPANESE } from '#infrastructure/catalog/tcgcsv.ts';
import { PriceCharting } from '#infrastructure/pricing/pricecharting.ts';
import { TcgdexPrices } from '#infrastructure/pricing/tcgdex-prices.ts';
import { CARD_READER_MODEL_IDS, cardReaderModelFrom } from '#domain/catalog/card-reader-models.ts';
import { dailyLimitFrom } from '#domain/catalog/photo-reads.ts';
import { AnthropicApi } from '#infrastructure/catalog/anthropic.ts';
import { JsonReadCounter } from '#infrastructure/catalog/read-counter-file.ts';
import { Security } from '#presentation/http/pipeline/security.ts';
import { createAccounts, createAlerts, createApp, createBackups, createCardLookups, createGuests, createLedgerUpkeep, createPriceUpdater } from './compose.ts';

const env = process.env;
const dataDir = path.resolve(env['DATA_DIR'] ?? 'data');
const port = Number(env['PORT'] ?? 4100);
// Secrets for outside services, kept out of the data directory's backups (a volume of its own in Docker).
const secretsDir = path.resolve(env['SECRETS_DIR'] ?? path.join(dataDir, 'secrets'));
const trust = env['TRUST_PROXY'];

const log = new Logger({ dir: path.join(dataDir, 'logs') });
const scheduler = new NodeScheduler();
/** Run a background job every `ms`, its errors logged and never thrown on. */
const every = (cat: Parameters<typeof safely>[1], what: string, ms: number, job: () => unknown) => scheduler.every(ms, () => safely(log, cat, what, job));
/** A file the server can't start without is damaged beyond recovery: say so plainly in the log, and stop. */
const orStop = <T>(what: string, make: () => T): T => {
  try {
    return make();
  } catch (err) {
    log.error('app', `Couldn't start: ${what}: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  }
};
const store = orStop('the ledger', () => new Store(dataDir));
if (store.recovered) log.error('app', store.recovered.message, { from: store.recovered.from, keptAs: store.recovered.damaged.setAside });
store.onError = (what: string, err: unknown) => log.error('app', `${what} failed: ${err instanceof Error ? (err.stack ?? err.message) : err}`);
const assets = new PhotoFiles(dataDir);
// PRICE_UPDATE_HOUR and PRICE_UPDATES are the starting schedule; administrators can change it.
const config = new AdminFile(dataDir, { pricing: { enabled: env['PRICE_UPDATES'] !== 'off', hour: Number(env['PRICE_UPDATE_HOUR'] ?? 5) } });
if (config.recovered) log.error('admin', config.recovered);
const backups = createBackups({ store, assets, config, log });
// The store's own daily copy (before the first change of a day) is followed by retention.
store.onDailyCopy = () => void backups.pruneCopies.execute().catch((err: unknown) => log.error('backup', `Applying retention failed: ${err instanceof Error ? err.message : String(err)}`));

// AUTH=off is only for running on your own computer: no sign-in at all.
const accounts = env['AUTH'] === 'off' ? undefined : orStop('the accounts', () => createAccounts({ dataDir, log }));
if (accounts) {
  // The first administrator from BINDER_PASSWORD, or a one-time setup code.
  const boot = await accounts.bootstrap.execute({ envPassword: env['BINDER_PASSWORD'] });
  if (!boot.ok) throw new Error(`BINDER_PASSWORD must be at least ${boot.error.min} characters`);
  // Also print the code plainly: the log entry hides values that look secret.
  if (boot.value.setupCode) process.stdout.write(`\n  First-run setup code: ${boot.value.setupCode}\n\n`);
} else {
  log.warn('security', 'AUTH=off: sign-in is turned off and anyone who can reach this server can use the ledger.');
  // With nobody signed in there is no administrator to let in past the limit.
  if (env['TRAFFIC_DIR']) log.warn('security', 'AUTH=off with TRAFFIC_DIR set: past the monthly traffic limit nobody can use the ledger until the limit is lifted.');
}

// SECURITY_ALLOWLIST: comma-separated IPs or IPv4 ranges never rate limited or blocked.
const security = new Security({ allowlist: (env['SECURITY_ALLOWLIST'] ?? '').split(',').map((s) => s.trim()).filter(Boolean) }, log);
security.start();

// TRAFFIC_DIR: where the server's traffic counter (Boards' deploy/ops) writes usage.json. Past the
// monthly limit only signed-in administrators are let in; without it there is no cutoff.
const traffic = env['TRAFFIC_DIR'] ? new FileTrafficMonitor(path.resolve(env['TRAFFIC_DIR']), scheduler) : undefined;
traffic?.start();

// Guests from the QR code (off until an administrator turns guest viewing on).
const guests = createGuests({ store, assets, log });
const guestSweep = every('app', 'Closing idle guest visits', 60_000, () => guests.sweep.execute());

// EVENT_LOG=1 writes every domain event (a binder, card or setting saved or deleted) to the log.
const events = new LocalEventBus();
if (/^(1|true|yes)$/i.test(env['EVENT_LOG'] ?? '')) events.subscribe((e) => log.info('app', `${e.type} ${e.collection}/${e.id}`));

// Cards sold or traded before sold cards left their binders are taken out now (one save).
const tidy = await createLedgerUpkeep({ store, log, events }).takeSoldCardsOut.execute();
if (!tidy.ok) log.error('app', `Taking sold cards out of their binders failed: ${tidy.error.message}`);

// CARD_LOOKUPS=off: no TCGdex lookups (card details, Any card, master sets) at all.
const cardDatabase = env['CARD_LOOKUPS'] === 'off' ? undefined : new TcgdexCardDatabase();
// TCGplayer prices and pictures from TCGdex.
const catalog = cardDatabase ? new TcgdexPrices() : undefined;
// PriceCharting's API, with the token administrators enter under Administration → Prices.
const pcToken = new FileSecret(secretsDir, 'pricecharting-token');
// PRICECHARTING_DAILY_LIMIT: most PriceCharting calls a day (2000 by default); the count is kept across restarts.
const pricecharting = new PriceCharting({ token: () => pcToken.read(), log, dailyLimit: Number(env['PRICECHARTING_DAILY_LIMIT']) || undefined, usageFile: path.join(dataDir, 'pricecharting-usage.json') });
// Claude reading scanned cards (the phone reads them when Claude can't), with the Anthropic API key administrators
// enter under Administration → Scan (a file of its own in SECRETS_DIR). CARD_READER_MODEL is the model
// until an administrator chooses one (claude-sonnet-5-5 by default, one of the four Administration → Scan lists); CARD_READER_DAILY_LIMIT the most readings a day (100) until an administrator sets one
// under Administration → Scan, counted across restarts.
const anthropicKey = new FileSecret(secretsDir, 'anthropic-api-key');
const cardReaderLimit = orStop('CARD_READER_DAILY_LIMIT', () => {
  const r = dailyLimitFrom(env['CARD_READER_DAILY_LIMIT']);
  if (!r.ok) throw new Error(`"${env['CARD_READER_DAILY_LIMIT']}" isn't a whole number of readings a day (0 turns reading with Claude off)`);
  return r.value;
});
const cardReaderModel = orStop('CARD_READER_MODEL', () => {
  const r = cardReaderModelFrom(env['CARD_READER_MODEL']);
  if (!r.ok) throw new Error(`"${env['CARD_READER_MODEL']}" isn't a model Administration → Scan offers: ${CARD_READER_MODEL_IDS.join(', ')}`);
  return r.value;
});
// TCGplayer's own catalog from tcgcsv.com (free, no key), for what TCGdex lacks.
const tcgcsv = catalog ? new TcgCsvClient() : undefined;
// Its Japanese catalog (category 85), for Japanese cards' prices and pictures.
const tcgcsvJapanese = catalog ? new TcgCsvClient({ category: TCGCSV_JAPANESE }) : undefined;
// Card details, new cards filling themselves in (details, then price and picture), Any card and
// master sets. The price update is made next: it fills cards' details with these too.
const cardLookups = cardDatabase ? createCardLookups({ store, database: cardDatabase, tcgcsv, tcgcsvJapanese, japaneseIndex: new JapaneseIndexFile(dataDir), sealedIndex: (language) => new SealedIndexFile(dataDir, language), updater: () => updater, log, events }) : undefined;
// Price watches: buy and sell alert emails through Gmail, with the app password administrators
// enter under Administration → Alerts (a file of its own in SECRETS_DIR).
const alerts = createAlerts({ store, config, password: new FileSecret(secretsDir, 'gmail-app-password'), log, events });
const checkWatches = () => alerts.checkWatches.execute().catch((err: unknown) => log.error('pricing', `Checking the price watches failed: ${err instanceof Error ? err.message : String(err)}`));
const updater = createPriceUpdater({ store, assets, log, config, events, details: cardLookups?.fillCard, catalog, tcgcsv: tcgcsv && new TcgplayerProducts(tcgcsv), tcgcsvJapanese: tcgcsvJapanese && new TcgplayerProducts(tcgcsvJapanese), pricecharting, timeZone: env['TZ'] || 'America/Vancouver', afterPrices: checkWatches });
updater.noteToken();
// An update the saved status says is running stopped with the server: say so (a red banner) and let it start again.
updater.runs.recover.execute();
updater.runs.daily.start();

// A crash is written to the log (and a running price update marked as interrupted, with the error)
// before the server stops; Docker then starts it again.
const crash = (kind: string) => (err: unknown) => {
  try {
    log.error('app', `The server crashed (${kind}): ${err instanceof Error && err.stack ? err.stack : String(err)}`);
    updater.runs.interrupt.execute({ cause: 'crash', error: err });
  } finally {
    process.exit(1);
  }
};
process.on('uncaughtException', crash('uncaught exception'));
process.on('unhandledRejection', crash('unhandled promise rejection'));
// New cards: details, then price and picture, straight away.
cardLookups?.watchNewCards.execute();
// TCGplayer's Japanese catalog, kept as a compact index: built once, then refreshed daily.
cardLookups?.refreshJapaneseCatalog.start();
// Every set's sealed products, one index per language: built once, then refreshed daily.
for (const r of cardLookups?.refreshSealedIndexes ?? []) r.start();

const app = createApp({
  events,
  store,
  assets,
  accounts,
  security,
  traffic,
  updater,
  log,
  config,
  backups,
  cardLookups,
  guests,
  alerts,
  pricecharting: { token: pcToken, api: pricecharting },
  cardReader: { key: anthropicKey, api: new AnthropicApi(), counter: new JsonReadCounter(path.join(dataDir, 'card-reader-usage.json')), defaultModel: cardReaderModel, defaultLimit: cardReaderLimit },
  envPassword: env['BINDER_PASSWORD'],
  trustProxy: trust === undefined ? undefined : /^\d+$/.test(trust) ? Number(trust) : trust === 'true',
});

// Housekeeping: today's copy of the ledger, and old trashed photos no copy of it refers to.
const housekeeping = () => backups.housekeeping.execute().catch((err: unknown) => log.error('backup', `Housekeeping failed: ${err instanceof Error ? err.message : String(err)}`));
housekeeping();
every('backup', 'Housekeeping', 60 * 60_000, housekeeping);
// status.txt for the server's nightly job (Boards' deploy/ops), which alerts on it. Every five
// minutes, so the job sees its own off-site copy reflected soon after making it.
const writeStatus = () => app.writeStatusFile().catch((err) => log.error('app', `Couldn't write the status file: ${err instanceof Error ? err.message : err}`));
void writeStatus();
every('app', 'Writing the status file', 5 * 60_000, writeStatus);
// Price watches after each price update (above), and every hour for prices logged by hand or a
// card's Update now.
every('pricing', 'Checking the price watches', 60 * 60_000, checkWatches);
// Save sessions' last-seen times once a minute rather than on every request.
every('auth', 'Saving sessions', 60_000, () => accounts?.flushSessions.execute());

const server = http.createServer(app);
server.listen(port, () => {
  const n = store.all();
  log.info('app', `Binder ledger on port ${port}: ${n.binders.length} binders, ${n.cards.length} cards, data in ${dataDir}`);
});
// Drop clients that send requests too slowly (slowloris) or hold idle connections open.
server.headersTimeout = 15_000;
server.requestTimeout = 120_000; // a whole request, including a large restore upload
server.keepAliveTimeout = 30_000;
server.maxHeadersCount = 100;

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    updater.runs.daily.stop();
    updater.runs.interrupt.execute({ cause: 'shutdown', why: `The server was stopped (${sig}: a restart or an update)` });
    cardLookups?.stop();
    security.stop();
    traffic?.stop();
    guestSweep();
    void accounts?.flushSessions.execute();
    server.close(() => process.exit(0));
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
