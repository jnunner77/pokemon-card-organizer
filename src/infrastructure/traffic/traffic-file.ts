import fs from 'node:fs';
import path from 'node:path';
import type { Scheduler } from '#application/catalog/ports.ts';
import type { TrafficMonitor, TrafficUsage } from '#application/traffic/ports.ts';

const EVERY_MS = 5_000;

const isBytes = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** The usage the text holds, or null when it isn't one. */
function usageFrom(text: string): TrafficUsage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const { month, usedBytes, limitBytes, over, checkedAt } = raw as Record<string, unknown>;
  if (typeof month !== 'string' || !isBytes(usedBytes) || !isBytes(limitBytes) || typeof over !== 'boolean' || typeof checkedAt !== 'string') return null;
  return { month, usedBytes, limitBytes, over, checkedAt };
}

/**
 * `usage.json` in `dir`, read when made and then every few seconds. No file means open: nothing is
 * counting. A file that can't be read or understood leaves the last answer standing.
 *
 * `month` and `checkedAt` don't change the answer: until the counter writes again, its last
 * decision stands, also in a new month, as it does for the other sites.
 */
export class FileTrafficMonitor implements TrafficMonitor {
  readonly #file: string;
  readonly #scheduler: Pick<Scheduler, 'every'>;
  readonly #listeners = new Set<() => void>();
  #usage: TrafficUsage | null = null;
  #stop: (() => void) | undefined;

  constructor(dir: string, scheduler: Pick<Scheduler, 'every'>) {
    this.#file = path.join(dir, 'usage.json');
    this.#scheduler = scheduler;
    this.refresh();
  }

  usage(): TrafficUsage | null {
    return this.#usage;
  }

  closed(): boolean {
    return this.#usage?.over === true;
  }

  onClosed(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  start(): void {
    this.#stop ??= this.#scheduler.every(EVERY_MS, () => this.refresh());
  }

  stop(): void {
    this.#stop?.();
    this.#stop = undefined;
  }

  /** Read the file again. */
  refresh(): void {
    const wasClosed = this.closed();
    try {
      this.#usage = usageFrom(fs.readFileSync(this.#file, 'utf8')) ?? this.#usage;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') this.#usage = null;
    }
    if (!wasClosed && this.closed()) for (const listener of this.#listeners) listener();
  }
}
