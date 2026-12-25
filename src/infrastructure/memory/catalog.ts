import { type AnyCardPrices, type AnyCardPricing, type AnyCardToPrice, type CardChange, type CardChanges, type CardDatabase, type CardPhotoReader, type CardPricing, type JapaneseIndexStore, type PhotoReadAnswer, type PhotoReadCounter, type Scheduler, type SealedIndexStore, SourceUnavailable, type TcgplayerCatalog } from '#application/catalog/ports.ts';
import type { TcgdexBrief, TcgdexCard, TcgdexSet, TcgdexSetBrief } from '#domain/catalog/tcgdex.ts';
import type { JapaneseIndexData } from '#domain/catalog/japanese.ts';
import type { ReadsToday } from '#domain/catalog/photo-reads.ts';
import type { SealedIndexData } from '#domain/catalog/sealed-products.ts';
import type { TcgGroup, TcgGroupContents, TcgProduct } from '#domain/catalog/tcgplayer.ts';
import type { Fields } from '#domain/ledger/document.ts';
import { list, setFrom, tcgdexPaths } from '../catalog/tcgdex.ts';

// The card databases, the price update, the cards' changes and time in memory, for application
// tests.

/**
 * The card database in memory: TCGdex's answers as recorded (by what was asked, as the API's
 * paths: "/cards?name=Pikachu"), and what it was asked. Anything not recorded isn't there (404).
 */
export class MemoryCardDatabase implements CardDatabase {
  readonly #answers: (path: string) => unknown;
  /** Every question, in order. */
  readonly asked: string[] = [];
  /** Set to fail every question, as when TCGdex can't be reached. */
  down = false;

  /** `answers`: recorded answers by path, or how to answer one (undefined: not there). */
  constructor(answers: ReadonlyMap<string, unknown> | ((path: string) => unknown)) {
    this.#answers = typeof answers === 'function' ? answers : (path) => answers.get(path);
  }

  async cardsNamed(name: string): Promise<readonly TcgdexBrief[]> {
    return list<TcgdexBrief>(this.#answer(tcgdexPaths.cardsNamed(name)));
  }

  async cardsNumbered(localId: string): Promise<readonly TcgdexBrief[]> {
    return list<TcgdexBrief>(this.#answer(tcgdexPaths.cardsNumbered(localId)));
  }

  async card(id: string): Promise<TcgdexCard> {
    // Recorded JSON, typed as the adapter types it.
    return this.#answer(tcgdexPaths.card(id)) as TcgdexCard;
  }

  async set(id: string): Promise<TcgdexSet> {
    return setFrom(this.#answer(tcgdexPaths.set(id)), id);
  }

  async sets(): Promise<readonly TcgdexSetBrief[]> {
    return list<TcgdexSetBrief>(this.#answer(tcgdexPaths.sets()));
  }

  async setsNamed(name: string): Promise<readonly TcgdexSetBrief[]> {
    return list<TcgdexSetBrief>(this.#answer(tcgdexPaths.setsNamed(name)));
  }

  async setsWithCode(code: string): Promise<readonly TcgdexSetBrief[]> {
    return list<TcgdexSetBrief>(this.#answer(tcgdexPaths.setsWithCode(code)));
  }

  async pocketSets(): Promise<ReadonlySet<string>> {
    try {
      const serie = this.#answer(tcgdexPaths.pocketSets()) as { sets?: unknown } | null;
      return new Set(list<{ id: string }>(serie?.sets).map((x) => x.id));
    } catch {
      return new Set();
    }
  }

  #answer(path: string): unknown {
    this.asked.push(path);
    if (this.down) throw new SourceUnavailable("Couldn't reach api.tcgdex.net: getaddrinfo ENOTFOUND api.tcgdex.net");
    const answer = this.#answers(path);
    if (answer === undefined) throw new SourceUnavailable('api.tcgdex.net answered 404', 404);
    return structuredClone(answer);
  }
}

/** TCGplayer's catalog in memory: its sets, and each set's products and prices. */
export class MemoryTcgplayerCatalog implements TcgplayerCatalog {
  readonly #groups: readonly TcgGroup[];
  readonly #contents: ReadonlyMap<number, TcgGroupContents>;
  /** Set to fail every download, as when tcgcsv.com doesn't answer. */
  down = false;
  /** How many times it was told to ask again. */
  resets = 0;
  /** How many times the list of sets was asked for. */
  lists = 0;
  /** How many times a set's products were asked for alone. */
  productLists = 0;
  /** The sets whose products were asked for alone, in order. */
  readonly productsAsked: number[] = [];

  constructor(groups: readonly TcgGroup[], contents: ReadonlyMap<number, TcgGroupContents>) {
    this.#groups = groups;
    this.#contents = contents;
  }

  reset(): void {
    this.resets++;
  }

  async groupList(): Promise<readonly TcgGroup[]> {
    this.lists++;
    if (this.down) throw new SourceUnavailable('tcgcsv.com answered 503', 503);
    return this.#groups;
  }

  async group(groupId: number): Promise<TcgGroupContents> {
    if (this.down) throw new SourceUnavailable('tcgcsv.com answered 503', 503);
    return this.#contents.get(groupId) ?? { products: [], prices: [] };
  }

  async products(groupId: number): Promise<readonly TcgProduct[]> {
    if (this.down) throw new SourceUnavailable('tcgcsv.com answered 503', 503);
    this.productLists++;
    this.productsAsked.push(groupId);
    return this.#contents.get(groupId)?.products ?? [];
  }
}

/** The Japanese card index's saved copy in memory. */
export class MemoryJapaneseIndexStore implements JapaneseIndexStore {
  saved: JapaneseIndexData | null = null;
  saves = 0;
  /** Set to fail loading, as with an unreadable file. */
  failLoad = false;

  async load(): Promise<JapaneseIndexData | null> {
    if (this.failLoad) throw new Error('japanese-cards.json is damaged');
    return this.saved ? structuredClone(this.saved) : null;
  }

  async save(data: JapaneseIndexData): Promise<void> {
    this.saves++;
    this.saved = structuredClone(data);
  }
}

/** A sealed product index's saved copy in memory. */
export class MemorySealedIndexStore implements SealedIndexStore {
  saved: SealedIndexData | null = null;
  saves = 0;
  /** Set to fail loading, as with an unreadable file. */
  failLoad = false;

  async load(): Promise<SealedIndexData | null> {
    if (this.failLoad) throw new Error('sealed-products.json is damaged');
    return this.saved ? structuredClone(this.saved) : null;
  }

  async save(data: SealedIndexData): Promise<void> {
    this.saves++;
    this.saved = structuredClone(data);
  }
}

/** Time that passes at once: pauses end straight away (each one noted), and jobs run when told to. */
export class InstantScheduler implements Scheduler {
  readonly pauses: number[] = [];
  readonly #jobs = new Map<number, { readonly ms: number; readonly job: () => void }>();
  #next = 0;

  async pause(ms: number): Promise<void> {
    this.pauses.push(ms);
  }

  after(ms: number, job: () => void): () => void {
    const id = this.#next++;
    this.#jobs.set(id, { ms, job });
    return () => void this.#jobs.delete(id);
  }

  readonly #repeating = new Map<number, { readonly ms: number; readonly job: () => void }>();

  every(ms: number, job: () => void): () => void {
    const id = this.#next++;
    this.#repeating.set(id, { ms, job });
    return () => void this.#repeating.delete(id);
  }

  /** How often each repeating job runs. */
  get repeating(): number[] {
    return [...this.#repeating.values()].map((j) => j.ms);
  }

  /** Run every repeating job once. */
  tick(): void {
    for (const j of [...this.#repeating.values()]) j.job();
  }

  /** The jobs waiting, by how long they were to wait. */
  get waiting(): number[] {
    return [...this.#jobs.values()].map((j) => j.ms);
  }

  /** Run every job waiting now. */
  runAll(): void {
    const jobs = [...this.#jobs.values()];
    this.#jobs.clear();
    for (const j of jobs) j.job();
  }
}

/** The cards' changes in memory: the cards come from a table; changes are told by the test. */
export class MemoryCardChanges implements CardChanges {
  readonly #cards: ReadonlyMap<string, Fields>;
  readonly #listeners = new Set<(change: CardChange) => void>();

  constructor(cards: ReadonlyMap<string, Fields>) {
    this.#cards = cards;
  }

  current(): readonly { readonly id: string; readonly card: Fields }[] {
    return [...this.#cards].map(([id, card]) => ({ id, card: structuredClone(card) }));
  }

  subscribe(listener: (change: CardChange) => void): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  /** Tell the listeners about a change. */
  emit(change: CardChange): void {
    for (const listener of this.#listeners) listener(change);
  }

  get listening(): number {
    return this.#listeners.size;
  }
}

/** The daily price update in memory: whether it can price a card now, and the cards it priced. */
export class MemoryCardPricing implements CardPricing {
  enabled = true;
  running = false;
  outcome = 'updated';
  readonly priced: string[] = [];
  /** Called as each card is priced (to look at the card then). */
  onPrice: (id: string) => void = () => undefined;

  canPriceNow(): boolean {
    return this.enabled && !this.running;
  }

  async updateCard(id: string): Promise<string> {
    this.priced.push(id);
    this.onPrice(id);
    return this.outcome;
  }
}

/** Any card priced in memory: each printing as the card database gives it, at fixed rates. */
export class MemoryAnyCardPricing implements AnyCardPricing {
  readonly asked: AnyCardToPrice[] = [];
  readonly warmed: AnyCardToPrice[] = [];
  warmFails = false;
  /** warm() waits for this. */
  hold: Promise<void> = Promise.resolve();

  async warm(card: AnyCardToPrice): Promise<void> {
    this.warmed.push(card);
    await this.hold;
    if (this.warmFails) throw new SourceUnavailable('TCGplayer did not answer');
  }

  rates(): { readonly usd: number } {
    return { usd: 1.37 };
  }

  async price(card: AnyCardToPrice): Promise<AnyCardPrices> {
    this.asked.push(card);
    return {
      printings: card.printings.map((p) => ({
        printing: { label: p.label, variant: p.variant, tcgplayer: p.tcgplayer ? { usd: p.tcgplayer.usd, url: null } : null, pricecharting: null, leftOut: null, price: null },
        product: p.tcgplayer?.productId ?? null,
      })),
      rates: { usd: 1.37 },
      notes: [],
    };
  }
}

/** Today's count of readings with Claude, in memory. */
export class MemoryReadCounter implements PhotoReadCounter {
  saved: ReadsToday | null = null;

  load(): ReadsToday | null {
    return this.saved;
  }

  save(reads: ReadsToday): void {
    this.saved = reads;
  }
}

/** Claude in memory: answers with `answer`, or fails with `failure`; notes what it was asked. */
export class FakeCardPhotoReader implements CardPhotoReader {
  answer: PhotoReadAnswer = { outcome: 'read', raw: { name: 'Pikachu', setCode: 'SVI', number: '063/198', language: 'en' } };
  failure: Error | null = null;
  readonly asked: { readonly bytes: Uint8Array; readonly key: string; readonly model: string }[] = [];

  async read(jpeg: Uint8Array, key: string, model: string): Promise<PhotoReadAnswer> {
    this.asked.push({ bytes: jpeg, key, model });
    if (this.failure) throw this.failure;
    return this.answer;
  }
}
