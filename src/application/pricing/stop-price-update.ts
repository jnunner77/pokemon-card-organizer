import { runName } from '#domain/pricing/run.ts';
import { changeRuns, endRun, saveProgress } from './current-run.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

/**
 * Stop the running update: it's written down as stopped (with how far it got) straight away and
 * another can start, even while a request it's waiting on never ends; its loop sees it was
 * stopped and ends without writing anything else. False when none is running.
 */
export class StopPriceUpdate {
  readonly #deps: PriceUpdateDeps;

  constructor(deps: PriceUpdateDeps) {
    this.#deps = deps;
  }

  execute({ by }: { readonly by: string }): boolean {
    const deps = this.#deps;
    if (!deps.current.running) return false;
    const stalled = !!deps.current.progress?.stalled;
    saveProgress(deps, true);
    const runs = deps.runs.load();
    const { problem, startedAt, done, total, scope } = runs;
    const stall = stalled && problem?.kind === 'stalled' && problem.startedAt === startedAt ? problem : null;
    endRun(deps, 'stopped');
    deps.log.warn('pricing', `${by} stopped the ${runName(scope)} at ${done} of ${total} cards${stall ? ' after it stalled' : ''}`);
    if (stall) changeRuns(deps, (after) => after.noteStoppedBy(by, stall));
    return true;
  }
}
