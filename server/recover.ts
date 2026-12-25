import type { ServerLog as Logger } from '#application/logging.ts';
import { safely } from '#application/safely.ts';
import type { Category } from '#domain/admin/log.ts';

// Recovering from failures instead of stopping: background jobs that catch and log their own
// errors and keep running, and saved files that are damaged (cut short by a full disk or a
// crash mid-write) set aside so the server can start from a good copy or its defaults.

export { safely };

/** Run a job every `ms` (not keeping the server alive), each run guarded by safely(). */
export function every(log: Logger, cat: Category, what: string, ms: number, fn: () => unknown): NodeJS.Timeout {
  const t = setInterval(() => safely(log, cat, what, fn), ms);
  t.unref();
  return t;
}

export { type Damaged, damagedMessage, readJson, setAside } from '#infrastructure/json-store/damaged.ts';
