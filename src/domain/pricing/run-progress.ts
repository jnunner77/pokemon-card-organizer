import type { CurrentCard } from './run.ts';

// A running update's progress, in memory: what to show, when it was last saved, and whether it has
// stalled. It's saved at most every PROGRESS_SAVE_MS while it runs (what that holds back is written
// on the watchdog's next tick), and always before the run ends or is flagged.

export const PROGRESS_SAVE_MS = 15_000;

export interface ShownProgress {
  readonly done: number;
  readonly current: CurrentCard | null;
}

export class RunProgress {
  /** What the run is doing now. */
  step: string | null;
  #progressAt: number;
  #shownAt = 0;
  /** Progress the throttle held back. */
  #unsaved = false;
  #shown: ShownProgress | null = null;
  #stalled = false;

  constructor(at: number, step: string | null) {
    this.#progressAt = at;
    this.step = step;
  }

  get unsaved(): boolean {
    return this.#unsaved;
  }

  get stalled(): boolean {
    return this.#stalled;
  }

  get shown(): ShownProgress | null {
    return this.#shown;
  }

  /** A card started. */
  started(card: string, at: Date): void {
    this.#progressAt = at.getTime();
    this.#shown = { done: this.#shown?.done ?? 0, current: { card, since: at.toISOString() } };
  }

  /** A card is finished; `done` are now. */
  counted(done: number): void {
    // A skipped card (gone from the store) counts before any card has started: keep its count too.
    this.#shown = { done, current: this.#shown?.current ?? null };
  }

  /** What to save now: when forced, or not saved for PROGRESS_SAVE_MS; else null (held back). */
  toSave(at: number, force: boolean): ShownProgress | null {
    if (!this.#shown) return null;
    if (!force && at - this.#shownAt < PROGRESS_SAVE_MS) {
      this.#unsaved = true;
      return null;
    }
    this.#shownAt = at;
    return this.#shown;
  }

  /** What toSave() gave was saved. */
  saved(at?: number): void {
    if (at !== undefined) this.#shownAt = at;
    this.#unsaved = false;
  }

  idleFor(at: number): number {
    return at - this.#progressAt;
  }

  flagStalled(): void {
    this.#stalled = true;
  }

  /** A card started after the run was flagged: it's no longer stalled. True when it had been. */
  moveOn(): boolean {
    const was = this.#stalled;
    this.#stalled = false;
    return was;
  }
}
