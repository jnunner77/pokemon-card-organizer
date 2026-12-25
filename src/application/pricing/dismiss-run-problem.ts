import type { PriceUpdateDeps } from './update-deps.ts';

/** Hide the banner about an update that was interrupted, stalled or failed. */
export class DismissRunProblem {
  readonly #deps: Pick<PriceUpdateDeps, 'runs' | 'log'>;

  constructor(deps: Pick<PriceUpdateDeps, 'runs' | 'log'>) {
    this.#deps = deps;
  }

  execute({ by }: { readonly by?: string } = {}): void {
    const { runs: repository, log } = this.#deps;
    const runs = repository.load();
    if (runs.dismiss()) repository.save(runs);
    if (by !== undefined) log.info('pricing', `${by} dismissed the price update problem`);
  }
}
