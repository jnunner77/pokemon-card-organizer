import type { RunScope } from '#domain/pricing/run.ts';
import { messageOf } from '../catalog/errors.ts';
import type { ServerLog } from '../logging.ts';
import type { CurrentRun } from './current-run.ts';
import type { RunPriceUpdate } from './run-price-update.ts';

const STARTED: Readonly<Record<RunScope, string>> = { all: 'a price update', prices: 'a price update (prices only)', pictures: 'a picture update' };

/** Update all cards now, without waiting for it. */
export class StartPriceUpdate {
  readonly #deps: { readonly run: Pick<RunPriceUpdate, 'execute'>; readonly current: CurrentRun; readonly log: ServerLog };

  constructor(deps: { readonly run: Pick<RunPriceUpdate, 'execute'>; readonly current: CurrentRun; readonly log: ServerLog }) {
    this.#deps = deps;
  }

  execute({ actor, scope, force }: { readonly actor: string; readonly scope: RunScope; readonly force: boolean }): { started: boolean; scope: RunScope | null } {
    const { run, current, log } = this.#deps;
    const already = current.running;
    run.execute('manual', scope, force).catch((err: unknown) => log.error('pricing', `Update failed: ${messageOf(err)}`));
    if (!already) log.info('pricing', `${actor} started ${STARTED[scope]}${force ? ', asking the card databases again' : ''}`);
    return { started: !already, scope: current.scope };
  }
}
