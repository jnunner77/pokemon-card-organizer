import { capital, type RunProblem, runName } from '#domain/pricing/run.ts';
import { saveProgress } from './current-run.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

/**
 * During a run, when no card has started for `stallMs` (a request that never ends, a site that
 * never answers): flag it as stalled, in the status and the log, naming the card and what it
 * was doing. Checked every half minute; it can then be stopped and started again.
 */
export class CheckStalledRun {
  readonly #deps: PriceUpdateDeps;

  constructor(deps: PriceUpdateDeps) {
    this.#deps = deps;
  }

  execute(): RunProblem | null {
    const deps = this.#deps;
    const { progress } = deps.current;
    if (!deps.current.running || !progress || progress.stalled) return null;
    const idleMs = progress.idleFor(deps.clock.now().getTime());
    if (idleMs < deps.stallMs) return null;
    saveProgress(deps, true);
    const runs = deps.runs.load();
    progress.flagStalled();
    const problem = runs.stalledProblem(idleMs, progress.step, deps.clock.now().toISOString());
    const { done, total, card, step } = problem;
    const minutes = Math.round(idleMs / 60_000);
    deps.log.error('pricing', `${capital(runName(runs.scope))} stalled: no progress for ${minutes} minutes at card ${Math.min(done + 1, total)} of ${total}${card ? ` (${card}, ${step ?? 'pricing'})` : ''}`, { done, total, card, step, minutes });
    runs.stalled(problem);
    deps.runs.save(runs);
    return problem;
  }
}
