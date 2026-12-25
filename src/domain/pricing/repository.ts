import type { PriceRuns } from './run.ts';

/**
 * Where the update's state is kept. Both are synchronous: a crash or a shutdown is written down
 * before the process ends, and starting, stopping and stall checks take effect at once.
 */
export interface PriceRunRepository {
  load(): PriceRuns;
  save(runs: PriceRuns): void;
}
