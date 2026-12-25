import { dayIn, hourIn } from '#domain/pricing/calendar.ts';
import type { PriceUpdateSchedule } from '../admin/ports.ts';
import { messageOf } from '../catalog/errors.ts';
import { safely } from '../safely.ts';
import type { RunPriceUpdate } from './run-price-update.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

/** The schedule: once a day after the set hour, including a day missed while the server was off. */
export class DailyPriceUpdate {
  readonly #deps: PriceUpdateDeps;
  readonly #run: Pick<RunPriceUpdate, 'execute'>;
  readonly #schedule: () => PriceUpdateSchedule;
  #cancel: (() => void) | null = null;

  constructor(deps: PriceUpdateDeps, run: Pick<RunPriceUpdate, 'execute'>, schedule: () => PriceUpdateSchedule) {
    this.#deps = deps;
    this.#run = run;
    this.#schedule = schedule;
  }

  /** Check every few minutes (the first time `firstMs` after the start, so a catch-up never begins while the host is still coming up). */
  start(everyMs = 10 * 60_000, firstMs = 10 * 60_000): void {
    const { log, scheduler, clock, timeZone, current } = this.#deps;
    const tick = () => {
      const sch = this.#schedule();
      if (!sch.enabled || current.running || hourIn(timeZone, clock.now()) < sch.hour) return;
      if (!this.dueToday()) return;
      this.#run.execute('schedule').catch((err: unknown) => log.error('pricing', `Daily price update failed: ${messageOf(err)}`));
    };
    const guarded = () => safely(log, 'pricing', 'Checking whether the daily price update is due', tick);
    this.#cancel = scheduler.every(everyMs, guarded);
    scheduler.after(firstMs, guarded);
  }

  stop(): void {
    this.#cancel?.();
    this.#cancel = null;
  }

  /** Whether the daily run is still to happen today (PriceRuns.isDue). */
  dueToday(): boolean {
    const { runs, clock, timeZone } = this.#deps;
    const dayOf = (at: Date) => dayIn(timeZone, at);
    return runs.load().isDue(dayOf(clock.now()), dayOf);
  }
}
