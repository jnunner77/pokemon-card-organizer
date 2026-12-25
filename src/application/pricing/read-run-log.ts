import type { LogEntry } from '#domain/admin/log.ts';
import type { PriceRunRepository } from '#domain/pricing/repository.ts';
import type { ServerLog } from '../logging.ts';
import type { Clock } from '../ports.ts';

/**
 * The log of the update with a problem (or the running one, or the last one): the pricing and
 * server lines from its start until the problem was noticed, read from the daily files so it
 * survives a restart or crash.
 */
export class ReadRunLog {
  readonly #deps: { readonly runs: PriceRunRepository; readonly log: ServerLog; readonly clock: Clock };

  constructor(deps: { readonly runs: PriceRunRepository; readonly log: ServerLog; readonly clock: Clock }) {
    this.#deps = deps;
  }

  execute(): { readonly from: string; readonly to: string; readonly entries: LogEntry[] } {
    const { runs, log, clock } = this.#deps;
    const { from, to } = runs.load().logWindow(clock.now());
    return { from, to, entries: log.between(from, to, { cats: ['pricing', 'app'], limit: 400 }) };
  }
}
