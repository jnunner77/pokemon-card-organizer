import { dayOf, readsOn } from '#domain/catalog/photo-reads.ts';
import type { ReadCardPhotoDeps } from './read-card-photo.ts';

/** Whether reading with Claude is on (a key is saved) and how many readings are left today. */
export class ShowPhotoReader {
  readonly #deps: Pick<ReadCardPhotoDeps, 'key' | 'counter' | 'clock' | 'dailyLimit'>;

  constructor(deps: Pick<ReadCardPhotoDeps, 'key' | 'counter' | 'clock' | 'dailyLimit'>) {
    this.#deps = deps;
  }

  execute(): { readonly available: boolean; readonly readsLeft: number } {
    const d = this.#deps;
    const left = Math.max(0, d.dailyLimit - readsOn(d.counter.load(), dayOf(d.clock.now())));
    return { available: d.key.info().set && d.dailyLimit > 0, readsLeft: left };
  }
}
