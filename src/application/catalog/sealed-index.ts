import type { IndexedSet, SealedIndexData, SealedIndexItem } from '#domain/catalog/sealed-products.ts';

/**
 * One language's sealed products across every TCGplayer set, in memory: each set with the names of
 * its sealed products. Searches read it straight away, whatever the refresh is doing; the refresh
 * puts one set at a time. It does no I/O.
 */
export class SealedIndex {
  readonly #sets = new Map<number, { set: IndexedSet; items: readonly SealedIndexItem[] }>();
  /** When the last complete build or refresh finished (ISO); null until the first build finishes. */
  completedAt: string | null = null;
  /** How far a refresh in progress is. */
  progress = { running: false, done: 0, total: 0 };

  /** Replace everything with a saved index. */
  load(data: SealedIndexData): void {
    this.#sets.clear();
    this.completedAt = data.completedAt;
    for (const s of data.sets) this.put(s.set, s.items);
  }

  /** Add or replace one set. */
  put(set: IndexedSet, items: readonly SealedIndexItem[]): void {
    this.#sets.set(set.groupId, { set, items });
  }

  drop(groupId: number): void {
    this.#sets.delete(groupId);
  }

  /** A set's name, code and date changed, its products didn't. */
  updateMeta(set: IndexedSet): void {
    const old = this.#sets.get(set.groupId);
    if (old) this.#sets.set(set.groupId, { set, items: old.items });
  }

  sets(): IndexedSet[] {
    return [...this.#sets.values()].map((s) => s.set);
  }

  /** What to save. */
  data(): SealedIndexData {
    return { version: 1, completedAt: this.completedAt, sets: this.all() };
  }

  /** Every set with its products. */
  all(): SealedIndexData['sets'] {
    return [...this.#sets.values()];
  }

  itemCount(): number {
    let n = 0;
    for (const s of this.#sets.values()) n += s.items.length;
    return n;
  }
}
