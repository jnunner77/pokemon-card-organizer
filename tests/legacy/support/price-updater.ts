// The price update as the suites from before the layers drove it: the composed one, with the old
// names added to the same object. No logic of its own.
import { PurgePriceCharting } from '../../../src/application/pricing/purge-pricecharting.ts';
import { RebuildPastPrices } from '../../../src/application/pricing/rebuild-past-prices.ts';
import { TodaysPrices as LayeredTodaysPrices } from '../../../src/application/pricing/todays-prices.ts';
import type { LookupPrices } from '../../../src/application/pricing/ports.ts';
import { createPriceUpdater, type UpdaterOptions } from '../../../src/compose.ts';
import type { RunReason, RunScope } from '../../../src/domain/pricing/run.ts';
import { PagePriceBlend } from '../../../src/infrastructure/pricing/page-price-blend.ts';
import { priceRunFailure } from '../../../src/presentation/pricing/errors.ts';

export { LOOKUP_SHARE, NO_TOKEN } from '../../../src/application/pricing/price-sources.ts';
export { thinAutoPrices } from '../../../src/domain/pricing/daily-entries.ts';
export { pricesDisagree } from '../../../src/domain/pricing/disagreement.ts';
export type { RunProblem, RunSummary } from '../../../src/domain/pricing/run.ts';

function build(options: UpdaterOptions) {
  const updater = createPriceUpdater(options);
  const { deps, runs } = updater;
  return Object.assign(updater, {
    assets: options.assets,
    now: () => deps.clock.now(),
    log: deps.log,
    delayMs: deps.delayMs,
    runAll: (reason: RunReason, scope?: RunScope, force?: boolean) => runs.run.execute(reason, scope, force),
    stop: (by: string) => runs.stop.execute({ by }),
    recover: () => runs.recover.execute(),
    checkStall: () => runs.checkStalled.execute(),
    shutdown: (why = 'The server was restarted or updated') => runs.interrupt.execute({ cause: 'shutdown', why }),
    crashed: (error: unknown) => runs.interrupt.execute({ cause: 'crash', error }),
    dismiss: () => runs.dismiss.execute(),
    dueToday: () => runs.daily.dueToday(),
    startScheduler: (everyMs?: number, firstMs?: number) => runs.daily.start(everyMs, firstMs),
    stopScheduler: () => runs.daily.stop(),
    rebuildPrices: async (apply: boolean, before?: () => string | null) => {
      const r = await new RebuildPastPrices({ ...deps, keepCopy: async () => before?.() ?? null }).execute({ apply });
      if (!r.ok) throw new Error(priceRunFailure(r.error).message);
      return r.value;
    },
    purgePriceCharting: async (forget: () => void) => {
      const r = await new PurgePriceCharting({ ...deps, priceChartingToken: { clear: forget }, priceChartingAccount: { forget: () => {} } }).execute();
      if (!r.ok) throw new Error(priceRunFailure(r.error).message);
      return r.value;
    },
  });
}

export type PriceUpdater = ReturnType<typeof build>;
export const PriceUpdater = function (options: UpdaterOptions) {
  return build(options);
} as unknown as new (options: UpdaterOptions) => PriceUpdater;

export class TodaysPrices extends LayeredTodaysPrices {
  constructor(updater?: LookupPrices) {
    super(new PagePriceBlend(), updater);
  }
}
