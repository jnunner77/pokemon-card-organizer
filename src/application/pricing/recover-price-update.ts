import type { RunProblem } from '#domain/pricing/run.ts';
import { endedRun } from './current-run.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

/**
 * At startup: the saved status says an update is running, but this server just started, so the
 * last one stopped without saying (killed, out of memory, the machine restarted). It's written
 * down as interrupted, and Update all prices now works again.
 */
export class RecoverPriceUpdate {
  readonly #deps: PriceUpdateDeps;

  constructor(deps: PriceUpdateDeps) {
    this.#deps = deps;
  }

  execute(): RunProblem | null {
    const deps = this.#deps;
    if (deps.current.running) return null;
    const runs = deps.runs.load();
    const problem = runs.recovered(endedRun(deps));
    if (!problem) return null;
    deps.runs.save(runs);
    deps.log.error('pricing', `${problem.title}: ${problem.message}`, { done: problem.done, total: problem.total, card: problem.card });
    return problem;
  }
}
