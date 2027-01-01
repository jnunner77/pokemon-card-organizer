import type { TrafficMonitor, TrafficUsage } from '#application/traffic/ports.ts';

/** A traffic limit tests set by hand. */
export class MemoryTrafficMonitor implements TrafficMonitor {
  readonly #listeners = new Set<() => void>();
  #usage: TrafficUsage | null = null;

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

  /** Reach the limit, or go back under it. */
  setOver(over: boolean): void {
    const wasClosed = this.closed();
    this.#usage = { month: '2027-01', usedBytes: over ? 2 : 0, limitBytes: 1, over, checkedAt: '2027-01-01T00:00:00.000Z' };
    if (!wasClosed && over) for (const listener of this.#listeners) listener();
  }
}
