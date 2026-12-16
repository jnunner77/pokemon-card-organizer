import { isCurrent, japaneseSetOf, nextRefresh, refreshPlan } from '#domain/catalog/japanese.ts';
import { sealedItemsOf } from '#domain/catalog/sealed-products.ts';
import type { CatalogDeps, SealedSource } from './deps.ts';
import { messageOf } from './errors.ts';

type Deps = Pick<CatalogDeps, 'sealedIndexes' | 'scheduler' | 'clock' | 'log'> & { readonly language: 'en' | 'ja' };

interface Outcome {
  readonly fetched: number;
  readonly dropped: number;
  readonly failed: boolean;
}

/**
 * Keeps one language's sealed product index up to date: built from TCGplayer's catalog once (a
 * few minutes of downloads at one set a second), then refreshed once a day, downloading only the
 * sets TCGplayer says changed plus a few of the oldest as a safety net. Sets are put into the
 * index as they arrive, so searches never wait for it, and the index is saved every few sets. It
 * runs in the background, paced, and stops when the server does.
 */
export class RefreshSealedIndex {
  /** Pause between sets (tcgcsv.com is one person's hobby). */
  static readonly gapMs = 1000;
  /** Sets downloaded between saves of the index. */
  static readonly saveEvery = 25;
  /** How long after the server starts the first build or a missed refresh begins (after the Japanese card index's). */
  static readonly firstRunAfterMs = 5 * 60_000;
  /** Sets in a row that fail before the source counts as down and the run stops. */
  static readonly giveUpAfter = 3;
  /** How long after a failed run the next one is tried. */
  static readonly retryAfterMs = 60 * 60_000;

  readonly #deps: Deps;
  #stopped = false;
  #cancel: (() => void) | null = null;
  #running: Promise<unknown> | null = null;

  constructor(deps: Deps) {
    this.#deps = deps;
  }

  get #label(): string {
    return `Sealed products index (${this.#deps.language === 'ja' ? 'Japanese' : 'English'})`;
  }

  /** Load the saved index and schedule the first run; nothing where the language's catalog isn't used. */
  start(): void {
    const source = this.#deps.sealedIndexes[this.#deps.language];
    if (!source) return;
    void (async () => {
      try {
        const data = await source.store.load();
        if (data) source.index.load(data);
        else this.#deps.log.info(`${this.#label}: rebuilding it`);
      } catch (error) {
        this.#deps.log.warn(`${this.#label}: couldn't read the saved index: ${messageOf(error)}`);
      }
      if (this.#stopped) return;
      const now = this.#deps.clock.now();
      const wait = isCurrent(source.index.completedAt, now) ? nextRefresh(now).getTime() - now.getTime() : RefreshSealedIndex.firstRunAfterMs;
      this.#schedule(wait);
    })();
  }

  /** The server is stopping: nothing more is downloaded or scheduled. */
  stop(): void {
    this.#stopped = true;
    this.#cancel?.();
    this.#cancel = null;
  }

  /** Resolves when the run in progress is done (for tests). */
  async idle(): Promise<void> {
    await this.#running?.catch(() => undefined);
  }

  /** Bring the index up to date; how many sets were downloaded and dropped, and whether it stopped on a failure. */
  async execute(): Promise<Outcome> {
    const source = this.#deps.sealedIndexes[this.#deps.language];
    if (!source || this.#stopped || source.index.progress.running) return { fetched: 0, dropped: 0, failed: false };
    const run = this.#run(source);
    this.#running = run;
    return run;
  }

  async #run(source: SealedSource): Promise<Outcome> {
    const { index, tcgplayer, store } = source;
    const { clock, scheduler, log } = this.#deps;
    let fetched = 0;
    let dropped = 0;
    let failed = false;
    index.progress = { running: true, done: 0, total: 0 };
    const save = async () => {
      try {
        await store.save(index.data());
      } catch (error) {
        log.error(`${this.#label}: couldn't save it: ${messageOf(error)}`);
      }
    };
    try {
      const now = clock.now();
      tcgplayer.reset();
      const groups = await tcgplayer.groupList();
      // An empty list is a bad answer, not TCGplayer dropping everything: keep what's stored, and a first build tries again.
      if (groups.length === 0) throw new Error('tcgcsv.com listed no sets, so the index is kept as it is');
      const plan = refreshPlan(index.sets(), groups, now);
      for (const id of plan.drop) index.drop(id);
      dropped = plan.drop.length;
      for (const s of plan.meta) index.updateMeta(s);
      index.progress = { running: true, done: 0, total: plan.fetch.length };
      const byId = new Map(groups.map((g) => [g.groupId, g]));
      let skipped = 0;
      let inARow = 0;
      for (const id of plan.fetch) {
        if (this.#stopped) break;
        const group = byId.get(id);
        if (!group) continue;
        let products;
        try {
          products = await tcgplayer.products(id);
          inARow = 0;
        } catch (error) {
          // One set's bad answer leaves that set out (it isn't stored, so the next run fetches it again);
          // several in a row (or the client's breaker) mean the source is down, which fails the run.
          skipped++;
          inARow++;
          log.warn(`${this.#label}: set ${id} skipped: ${messageOf(error)}`);
          if (inARow >= RefreshSealedIndex.giveUpAfter) throw error;
          continue;
        }
        index.put(japaneseSetOf(group, now.toISOString()), sealedItemsOf(products));
        fetched++;
        index.progress = { running: true, done: fetched, total: plan.fetch.length };
        if (fetched % RefreshSealedIndex.saveEvery === 0) await save();
        await scheduler.pause(RefreshSealedIndex.gapMs);
      }
      if (!this.#stopped) index.completedAt = now.toISOString();
      if (skipped > 0) log.warn(`${this.#label}: ${skipped} sets skipped, to be tried again at the next run`);
      log.info(`${this.#label}: ${fetched} sets downloaded (${plan.fetch.length} changed), ${index.itemCount()} products`);
    } catch (error) {
      failed = true;
      log.warn(`${this.#label}: ${messageOf(error)}`);
    }
    await save();
    index.progress = { ...index.progress, running: false };
    if (!this.#stopped) this.#schedule(failed ? RefreshSealedIndex.retryAfterMs : nextRefresh(clock.now()).getTime() - clock.now().getTime());
    return { fetched, dropped, failed };
  }

  #schedule(ms: number): void {
    this.#cancel?.();
    this.#cancel = this.#deps.scheduler.after(ms, () => void this.execute().catch(() => undefined));
  }
}
