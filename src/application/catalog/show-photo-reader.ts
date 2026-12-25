import { dailyLimitNow, dayOf, readsOn } from '#domain/catalog/photo-reads.ts';
import type { ReadCardPhotoDeps } from './read-card-photo.ts';

/** Whether reading with Claude is on (a key is saved) and how many readings are left today. */
export class ShowPhotoReader {
  readonly #deps: Pick<ReadCardPhotoDeps, 'key' | 'counter' | 'clock' | 'settings' | 'defaultLimit'>;

  constructor(deps: Pick<ReadCardPhotoDeps, 'key' | 'counter' | 'clock' | 'settings' | 'defaultLimit'>) {
    this.#deps = deps;
  }

  execute(): { readonly available: boolean; readonly readsLeft: number } {
    const d = this.#deps;
    const limit = dailyLimitNow(d.settings.get().cardReaderDailyLimit, d.defaultLimit);
    const left = Math.max(0, limit - readsOn(d.counter.load(), dayOf(d.clock.now())));
    return { available: d.key.info().set && limit > 0, readsLeft: left };
  }
}
