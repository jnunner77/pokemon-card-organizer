import type { RunProblem } from '#domain/pricing/run.ts';
import { messageOf } from '../catalog/errors.ts';
import { changeRuns, endRun, saveProgress } from './current-run.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

export type Interruption =
  /** The server is shutting down (a restart or an update). */
  | { readonly cause: 'shutdown'; readonly why: string }
  | { readonly cause: 'crash'; readonly error: unknown };

/** The server is about to stop: a running update is written down as interrupted. All of it is synchronous. */
export class InterruptPriceUpdate {
  readonly #deps: PriceUpdateDeps;

  constructor(deps: PriceUpdateDeps) {
    this.#deps = deps;
  }

  execute(interruption: Interruption): RunProblem | null {
    const deps = this.#deps;
    if (!deps.current.running) return null;
    const why = interruption.cause === 'shutdown' ? `${interruption.why} during the update.` : `The server crashed during the update: ${messageOf(interruption.error)}.`;
    saveProgress(deps, true);
    const step = deps.current.progress?.step ?? null;
    const problem = deps.runs.load().interruptedProblem(why, interruption.cause === 'shutdown', step, deps.clock.now().toISOString());
    endRun(deps, 'interrupted');
    changeRuns(deps, (runs) => runs.report(problem));
    deps.log.error('pricing', `${problem.title}: ${problem.message}`, { done: problem.done, total: problem.total, card: problem.card });
    return problem;
  }
}
