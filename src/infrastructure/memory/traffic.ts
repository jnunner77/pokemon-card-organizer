import type { TrafficMonitor } from '#application/traffic/ports.ts';

/** A traffic limit tests set by hand. */
export class MemoryTrafficMonitor implements TrafficMonitor {
  readonly #listeners = new Set<() => void>();
  #over = false;

  closed(): boolean {
    return this.#over;
  }

  onClosed(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Reach the limit, or go back under it. */
  setOver(over: boolean): void {
    const wasClosed = this.#over;
    this.#over = over;
    if (!wasClosed && over) for (const listener of this.#listeners) listener();
  }
}
