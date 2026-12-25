import { dayIn } from '#domain/pricing/calendar.ts';
import { type CardOutcome, type EndedRun, type PriceRuns, type RunScope, type RunSummary, zeroCounts } from '#domain/pricing/run.ts';
import type { RunProgress } from '#domain/pricing/run-progress.ts';
import type { SiteBreaker } from '#domain/pricing/site-breaker.ts';
import type { PriceGuideLookup } from './ports.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

// The running price update, shared by the use cases that run, watch and stop it, and how its
// state is changed.

/** What a run keeps once it's asking the sites. */
export interface RunSession {
  readonly scope: RunScope;
  /** Ask the card databases again even about cards they were asked about this week (a manual run). */
  readonly force: boolean;
  guide: PriceGuideLookup | null;
  readonly breaker: SiteBreaker;
}

export class CurrentRun {
  promise: Promise<RunSummary> | null = null;
  /** Which run is current: a stopped run's loop sees this change and ends without writing anything. */
  generation = 0;
  session: RunSession | null = null;
  progress: RunProgress | null = null;
  counts: Record<CardOutcome, number> | null = null;
  cancelWatchdog: (() => void) | null = null;

  get running(): boolean {
    return !!this.promise;
  }

  /** What the running update does, or null when none is running. */
  get scope(): RunScope | null {
    return this.promise ? (this.session?.scope ?? 'all') : null;
  }

  /** What the run is doing, once it's asking the sites. */
  step(text: string): void {
    if (this.session && this.progress) this.progress.step = text;
  }
}

/** Change the saved state as it is now, as one save. */
export function changeRuns<T>(deps: Pick<PriceUpdateDeps, 'runs'>, change: (runs: PriceRuns) => T): T {
  const runs = deps.runs.load();
  const result = change(runs);
  deps.runs.save(runs);
  return result;
}

/** Save the run's progress (done, current card) when `force`d or when it hasn't been saved for a while. */
export function saveProgress(deps: Pick<PriceUpdateDeps, 'runs' | 'clock' | 'current'>, force: boolean, done?: number): void {
  const { progress } = deps.current;
  if (!progress) return;
  if (done !== undefined) progress.counted(done);
  const shown = progress.toSave(deps.clock.now().getTime(), force);
  if (!shown) return;
  changeRuns(deps, (runs) => runs.progressed(shown.done, shown.current));
  progress.saved();
}

/** What a history row for the run that's ending needs, as things are now. */
export function endedRun(deps: Pick<PriceUpdateDeps, 'clock' | 'timeZone' | 'ledger' | 'current'>): EndedRun {
  const { current, timeZone } = deps;
  return {
    at: deps.clock.now().toISOString(),
    dayOf: (at) => dayIn(timeZone, at),
    counts: current.running && current.counts ? { ...current.counts } : zeroCounts(),
    main: deps.ledger.main(),
  };
}

/** End the running update now: its loop sees the change and ends without writing anything. */
export function endRun(deps: PriceUpdateDeps, how: 'stopped' | 'interrupted'): void {
  saveProgress(deps, true);
  const run = endedRun(deps);
  const { current } = deps;
  current.generation++;
  current.cancelWatchdog?.();
  current.cancelWatchdog = null;
  current.promise = null;
  current.session = null;
  current.counts = null;
  current.progress = null;
  changeRuns(deps, (runs) => runs.ended(how, run));
}
