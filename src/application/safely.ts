import type { Category } from '#domain/admin/log.ts';
import type { ServerLog } from './logging.ts';

// Recovering from failures instead of stopping: background jobs catch and log their own errors and
// keep running.

const message = (err: unknown) => (err instanceof Error ? (err.stack ?? err.message) : String(err));

const isThenable = (v: unknown): v is Promise<unknown> => typeof v === 'object' && v !== null && 'catch' in v && typeof v.catch === 'function';

/** Run a job; an error (thrown or rejected) is logged as an error, never thrown on. */
export function safely(log: ServerLog, cat: Category, what: string, fn: () => unknown): void {
  try {
    const r = fn();
    if (isThenable(r)) r.catch((err: unknown) => log.error(cat, `${what} failed: ${message(err)}`));
  } catch (err) {
    log.error(cat, `${what} failed: ${message(err)}`);
  }
}
