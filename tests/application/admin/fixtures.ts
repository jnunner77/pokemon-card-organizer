import { AdminOverview } from '#application/admin/admin-overview.ts';
import { ChangeCardReaderModel } from '#application/admin/change-card-reader-model.ts';
import { ChangeCardReaderLimit } from '#application/admin/change-card-reader-limit.ts';
import { ChangePriceMethod } from '#application/admin/change-price-method.ts';
import { ChangePriceRounding } from '#application/admin/change-price-rounding.ts';
import { ReadPriceRounding } from '#application/admin/read-price-rounding.ts';
import { ChangePriceSchedule } from '#application/admin/change-price-schedule.ts';
import type { AccountChecks, AdminDeps } from '#application/admin/deps.ts';
import { ListProblems } from '#application/admin/list-problems.ts';
import { MarkProblemsSeen } from '#application/admin/mark-problems-seen.ts';
import { OpenLogFile } from '#application/admin/open-log-file.ts';
import { OverviewChecks } from '#application/admin/overview-checks.ts';
import { ReadCardReaderSettings } from '#application/admin/read-card-reader-settings.ts';
import { RemoveAnthropicKey } from '#application/admin/remove-anthropic-key.ts';
import { SaveAnthropicKey } from '#application/admin/save-anthropic-key.ts';
import { ReadPriceSettings } from '#application/admin/read-price-settings.ts';
import { RemovePriceChartingToken } from '#application/admin/remove-pricecharting-token.ts';
import { ReportPageError } from '#application/admin/report-page-error.ts';
import { SavePriceChartingToken } from '#application/admin/save-pricecharting-token.ts';
import { SearchLogs } from '#application/admin/search-logs.ts';
import { WriteStatusFile } from '#application/admin/write-status-file.ts';
import { FakeAnthropicAccount, FixedRuntime, MemoryAdminSettings, MemoryDisk, MemoryOffsiteRecord, MemoryPriceCharting, MemoryPriceUpdateRecord, MemoryPriceUpdates, MemorySecurityWatch, MemoryStatusFile, MemoryTokenVault } from '#infrastructure/memory/admin.ts';
import { MemoryReadCounter } from '#infrastructure/memory/catalog.ts';
import { MemoryLedger } from '#infrastructure/memory/ledger.ts';
import { MemoryPhotoStore } from '#infrastructure/memory/photos.ts';
import { Logger } from '#infrastructure/logging/logger.ts';

/** Administration's dependencies in memory, on a clock the test moves. */
export function setUp(o: { readonly prices?: boolean; readonly pricecharting?: boolean; readonly cardReader?: boolean; readonly accounts?: AccountChecks | null } = {}) {
  let now = new Date('2026-10-03T12:00:00.000Z');
  const clock = { now: () => now };
  const log = new Logger({ stdout: false, now: clock.now });
  const settings = new MemoryAdminSettings();
  const ledger = new MemoryLedger();
  const prices = new MemoryPriceUpdates();
  const priceRecord = new MemoryPriceUpdateRecord();
  const token = new MemoryTokenVault();
  token.now = clock.now;
  const account = new MemoryPriceCharting();
  const anthropicKey = new MemoryTokenVault();
  anthropicKey.now = clock.now;
  const anthropic = new FakeAnthropicAccount();
  const counter = new MemoryReadCounter();
  const statusFile = new MemoryStatusFile();
  const offsite = new MemoryOffsiteRecord();
  const security = new MemorySecurityWatch();
  const disk = new MemoryDisk();
  const deps: AdminDeps = {
    settings,
    log,
    clock,
    disk,
    statusFile,
    offsite,
    runtime: new FixedRuntime(),
    ledger: ledger.reader,
    photos: new MemoryPhotoStore(),
    backups: { execute: async () => ({ newestDaily: '2026-10-03T00:05:00.000Z', dailyCopies: 2, snapshots: 0, bytes: 10, retention: { daily: 14, weekly: 8, monthly: 12 } }) },
    accounts: o.accounts === undefined ? null : o.accounts,
    security,
    prices: o.prices === false ? null : prices,
    priceRecord,
    pricecharting: o.pricecharting === false ? null : { token, account },
    cardReader: o.cardReader === false ? null : { key: anthropicKey, account: anthropic, counter, defaultModel: 'claude-sonnet-5-5', defaultLimit: 100 },
  };
  const checks = new OverviewChecks(deps);
  return {
    deps,
    log,
    settings,
    ledger,
    prices,
    priceRecord,
    token,
    account,
    anthropicKey,
    anthropic,
    counter,
    statusFile,
    offsite,
    security,
    disk,
    setNow: (d: Date) => void (now = d),
    checks,
    overview: new AdminOverview({ ...deps, checks }),
    writeStatusFile: new WriteStatusFile({ ...deps, checks }),
    readPriceSettings: new ReadPriceSettings(deps),
    changePriceSchedule: new ChangePriceSchedule(deps),
    changePriceMethod: new ChangePriceMethod(deps),
    readPriceRounding: new ReadPriceRounding(deps),
    changePriceRounding: new ChangePriceRounding(deps),
    saveToken: new SavePriceChartingToken(deps),
    removeToken: new RemovePriceChartingToken(deps),
    readCardReader: new ReadCardReaderSettings(deps),
    changeLimit: new ChangeCardReaderLimit(deps),
    changeModel: new ChangeCardReaderModel(deps),
    saveKey: new SaveAnthropicKey(deps),
    removeKey: new RemoveAnthropicKey(deps),
    listProblems: new ListProblems(deps),
    markProblemsSeen: new MarkProblemsSeen(deps),
    searchLogs: new SearchLogs(deps),
    openLogFile: new OpenLogFile(deps),
    reportPageError: new ReportPageError(deps),
  };
}
