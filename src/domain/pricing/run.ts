import type { PriceMethod } from '../admin/settings.ts';
import { type Fields, isRecord } from '../ledger/document.ts';
import type { PriceSite } from './products.ts';

// The state of the price updates (the ledger's settings/pricing, which every page follows): the
// running one and how far it got, a problem with one, the last runs and the recent history.

/** What happened when a card was priced. */
export type CardOutcome = 'updated' | 'needsMatch' | 'noPrice' | 'noPicture' | 'failed' | 'skipped' | 'off';

/**
 * What an update does to each card: `all` looks up its blank details, logs today's price and
 * downloads its picture (the daily update, and Update all cards → Everything, which also looks
 * cards up again that were looked up this week); `prices` only logs prices; `pictures` only
 * pictures the cards without an official picture or with a smaller one, and logs no price.
 */
export type RunScope = 'all' | 'prices' | 'pictures';
export type RunReason = 'schedule' | 'manual';

const RUN_NAME: Readonly<Record<RunScope, string>> = { all: 'price update', prices: 'price update', pictures: 'picture update' };
const isScope = (v: unknown): v is RunScope => v === 'all' || v === 'prices' || v === 'pictures';
export const runName = (scope: unknown): string => RUN_NAME[isScope(scope) ? scope : 'all'];
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const zeroCounts = (): Record<CardOutcome, number> => ({ updated: 0, needsMatch: 0, noPrice: 0, noPicture: 0, failed: 0, skipped: 0, off: 0 });

export interface RunSummary {
  reason: RunReason;
  /** What it updated (missing on runs from before there was a choice: they were `all`). */
  scope?: RunScope;
  date: string;
  startedAt: string;
  finishedAt: string;
  rate: number;
  rateDate: string | null;
  counts: Record<CardOutcome, number>;
  errors: { card: string; error: string }[];
  /** Sites that weren't used for (part of) the run, and why: they refused our requests or kept failing. */
  sitesOut?: Partial<Record<PriceSite, string>>;
  /** A run that didn't get through every card, and how far it got. */
  ended?: 'interrupted' | 'stopped' | 'failed';
  done?: number;
  total?: number;
}

/**
 * Something that went wrong with an update: the server stopped or crashed during it, it stopped
 * making progress, or it failed partway. Kept in the status (so every page shows it, in red) until
 * someone dismisses it, even after a later update goes fine, so it isn't missed.
 */
export interface RunProblem {
  kind: 'interrupted' | 'stalled' | 'failed';
  title: string;
  message: string;
  /** When it was noticed. */
  at: string;
  /** The run it happened to (its log is the pricing log from then to `at`). */
  startedAt: string | null;
  reason: RunReason | null;
  done: number;
  total: number;
  /** The card it was on, and what it was doing. */
  card: string | null;
  step: string | null;
  /** The server was shut down on purpose (a restart or an update), so the daily run may start again. */
  graceful?: boolean;
  /** A stalled run that moved on, or a later update that went through every card. */
  recoveredAt?: string | null;
}

/** The card a running update is on, and since when. */
export interface CurrentCard {
  readonly card: string;
  readonly since: string;
}

/** What a history row for a run that didn't finish needs, besides the saved state. */
export interface EndedRun {
  readonly at: string;
  /** The day a time falls on, in the ledger's time zone. */
  readonly dayOf: (at: Date) => string;
  readonly counts: Record<CardOutcome, number>;
  /** The ledger's saved exchange rate (settings/main). */
  readonly main: Fields;
}

// The saved state was written by this class; an older or partial record still counts as there.
const isProblem = (v: unknown): v is RunProblem => isRecord(v);
const isSummary = (v: unknown): v is RunSummary => isRecord(v);

/** The update's saved state. Fields it doesn't know are kept, and each change merges into it. */
export class PriceRuns {
  #fields: Fields;

  private constructor(fields: Fields) {
    this.#fields = fields;
  }

  static reconstitute(fields: Fields): PriceRuns {
    return new PriceRuns(fields);
  }

  toSnapshot(): Fields {
    return this.#fields;
  }

  get running(): boolean {
    return !!this.#fields['running'];
  }

  get startedAt(): string | null {
    const v = this.#fields['startedAt'];
    return typeof v === 'string' ? v : null;
  }

  get scope(): unknown {
    return this.#fields['scope'];
  }

  get done(): number {
    return Number(this.#fields['done']) || 0;
  }

  get total(): number {
    return Number(this.#fields['total']) || 0;
  }

  /** The card the update is on. */
  get card(): string | null {
    const current = this.#fields['current'];
    return isRecord(current) && typeof current['card'] === 'string' ? current['card'] : null;
  }

  get problem(): RunProblem | null {
    const p = this.#fields['problem'];
    return isProblem(p) ? p : null;
  }

  get lastRun(): RunSummary | null {
    const r = this.#fields['lastRun'];
    return isSummary(r) ? r : null;
  }

  get history(): readonly RunSummary[] {
    const h = this.#fields['history'];
    return Array.isArray(h) ? h.filter(isSummary) : [];
  }

  start(run: { readonly startedAt: string; readonly reason: RunReason; readonly scope: RunScope; readonly total: number }): void {
    const { startedAt, reason, scope, total } = run;
    this.#merge({ running: true, startedAt, reason, scope, ...(scope === 'pictures' ? {} : { pricesStartedAt: startedAt }), done: 0, total, current: null });
  }

  progressed(done: number, current: CurrentCard | null): void {
    this.#merge({ done, current });
  }

  /** A run that had stalled started a card: its problem says so. The card it had stalled on, or null when the problem isn't this run's stall. */
  movedOn(shown: { readonly done: number; readonly current: CurrentCard | null }, at: string): { readonly card: string | null } | null {
    const p = this.problem;
    if (p?.kind !== 'stalled' || p.startedAt !== this.#fields['startedAt']) return null;
    this.#merge({ done: shown.done, current: shown.current, problem: { ...p, recoveredAt: at, message: `${p.message} It moved on by itself afterwards.` } });
    return { card: p.card };
  }

  /** The run went through every card. An earlier problem stays shown (until dismissed), saying that this update went through. */
  finished(done: number, summary: RunSummary): void {
    const prior = this.problem;
    const problem = prior && !prior.recoveredAt ? { ...prior, recoveredAt: summary.finishedAt } : (prior ?? null);
    this.#merge({ running: false, done, current: null, [summary.scope === 'pictures' ? 'lastPictureRun' : 'lastRun']: summary, problem, history: this.#withHistory(summary) });
  }

  /** The problem of a run that stopped with an error partway. */
  failureProblem(run: { readonly scope: RunScope; readonly startedAt: string; readonly reason: RunReason; readonly done: number; readonly total: number; readonly error: string; readonly step: string | null; readonly at: string }): RunProblem {
    const { scope, startedAt, reason, done, total, error, step, at } = run;
    return {
      kind: 'failed',
      title: `The ${runName(scope)} failed at card ${Math.min(done + 1, total)} of ${total}`,
      message: `It stopped with an error: ${error}. The cards before it were priced. Start it again; if it fails the same way, the log below shows where.`,
      at,
      startedAt,
      reason,
      done,
      total,
      card: this.card,
      step,
    };
  }

  /**
   * A run failed partway. A price update is written as the day's update so the daily run doesn't
   * start it again and again; the banner says what happened.
   */
  failed(done: number, summary: RunSummary, problem: RunProblem): void {
    this.#merge({ running: false, done, current: null, [summary.scope === 'pictures' ? 'lastPictureRun' : 'lastRun']: summary, problem, history: this.#withHistory(summary) });
  }

  /** The problem of a run that hasn't started a card for `idleMs`. */
  stalledProblem(idleMs: number, step: string | null, at: string): RunProblem {
    const { done, total, card } = this;
    const mins = Math.round(idleMs / 60_000);
    return {
      kind: 'stalled',
      title: `The ${runName(this.scope)} is stuck at card ${Math.min(done + 1, total)} of ${total}`,
      message: `Nothing has happened for ${mins} minute${mins === 1 ? '' : 's'}${card ? ` while ${step ?? 'pricing'} for ${card}` : step ? ` while ${step}` : ''}. Stop it and start it again; the log below shows its last steps.`,
      at,
      startedAt: this.startedAt,
      reason: this.#reason(),
      done,
      total,
      card,
      step,
    };
  }

  stalled(problem: RunProblem): void {
    this.#merge({ problem });
  }

  /** The running update ended before it finished: a history row for it. */
  ended(how: 'stopped' | 'interrupted', run: EndedRun): void {
    const history = this.#historyEntry(how, run);
    this.#merge({ running: false, current: null, ...(history ? { history: this.#withHistory(history) } : {}) });
  }

  /** Who stopped a stalled run. */
  noteStoppedBy(by: string, stall: RunProblem): void {
    this.#merge({ problem: { ...stall, message: `${stall.message} ${by} stopped it.` } });
  }

  /** The problem of a run the server's stopping cut short. */
  interruptedProblem(why: string, graceful: boolean, step: string | null, at: string): RunProblem {
    const { done, total, card } = this;
    return {
      kind: 'interrupted',
      title: `The ${runName(this.scope)} was interrupted at card ${Math.min(done + 1, total)} of ${total}`,
      message: `${why}${card ? (step ? ` It was ${step} for ${card}.` : ` It was on ${card}.`) : ''} ${done} card${done === 1 ? ' was' : 's were'} priced before that. ${graceful ? 'The daily update starts again by itself once the server is back, or start it again now.' : 'Start it again; the log below shows its last lines.'}`,
      at,
      startedAt: this.startedAt,
      reason: this.#reason(),
      done,
      total,
      card,
      step,
      ...(graceful ? { graceful: true } : {}),
    };
  }

  /** Keep a problem in the state. */
  report(problem: RunProblem): void {
    this.#merge({ problem });
  }

  /**
   * The saved state says an update is running, but nothing is running it: it stopped without
   * saying. Null when it doesn't say so.
   */
  recovered(run: EndedRun): RunProblem | null {
    if (!this.running) return null;
    const problem = this.interruptedProblem('The server stopped unexpectedly during the update (it crashed, ran out of memory, or was killed).', false, null, run.at);
    const history = this.#historyEntry('interrupted', run);
    this.#merge({ running: false, current: null, problem, ...(history ? { history: this.#withHistory(history) } : {}) });
    return problem;
  }

  /** Hide the problem banner; false when there was none. */
  dismiss(): boolean {
    if (!this.#fields['problem']) return false;
    this.#merge({ problem: null });
    return true;
  }

  /** Tell the page whether PriceCharting has its token, and how daily prices are worked out; false when it already knows. */
  noteSettings(pricecharting: boolean, priceMethod: PriceMethod): boolean {
    if (this.#fields['pricecharting'] === pricecharting && JSON.stringify(this.#fields['priceMethod']) === JSON.stringify(priceMethod)) return false;
    this.#merge({ pricecharting, priceMethod });
    return true;
  }

  /**
   * Whether the daily run hasn't happened yet today: no update finished today, and none started
   * today except one the server's restart cut short (that one starts again). One that crashed the
   * server or was stopped isn't started again by itself, so a run that crashes doesn't do it all day.
   */
  isDue(today: string, dayOf: (at: Date) => string): boolean {
    if (this.lastRun?.date === today) return false;
    // A picture update (kept in lastPictureRun) doesn't count: the day's prices are still to be logged.
    const startedAt = this.#fields['pricesStartedAt'] ?? (this.scope === 'pictures' ? undefined : this.#fields['startedAt']);
    if (typeof startedAt !== 'string' || !startedAt || dayOf(new Date(startedAt)) !== today) return true;
    const p = this.problem;
    return !!p && p.kind === 'interrupted' && !!p.graceful && p.startedAt === startedAt;
  }

  /**
   * The span of the log worth showing: of the update with a problem, the running one, or the last
   * one; else the last hour.
   */
  logWindow(now: Date): { readonly from: string; readonly to: string } {
    const p = this.problem;
    const nowIso = now.toISOString();
    const startedAt = this.startedAt;
    const minute = 60_000;
    const back = (iso: string, ms: number) => new Date(Date.parse(iso) - ms).toISOString();
    const ahead = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
    if (p) {
      // until a later update started, or now
      return { from: back(p.startedAt ?? back(p.at, 60 * minute), minute), to: startedAt && p.startedAt && startedAt > p.startedAt ? startedAt : nowIso };
    }
    if (this.running && startedAt) return { from: back(startedAt, minute), to: nowIso };
    const last = this.lastRun;
    if (last) return { from: back(last.startedAt, minute), to: ahead(last.finishedAt, minute) };
    return { from: back(nowIso, 60 * minute), to: nowIso };
  }

  #reason(): RunReason | null {
    const r = this.#fields['reason'];
    return r === 'schedule' || r === 'manual' ? r : null;
  }

  /** A history row from the saved state: its counts are only known while it runs. */
  #historyEntry(ended: 'stopped' | 'interrupted', run: EndedRun): RunSummary | null {
    const startedAt = this.startedAt;
    if (!startedAt) return null;
    const scope = this.scope;
    const rateDate = run.main['usdToCadDate'];
    return {
      reason: this.#reason() ?? 'schedule',
      ...(isScope(scope) ? { scope } : {}),
      date: run.dayOf(new Date(startedAt)),
      startedAt,
      finishedAt: run.at,
      rate: Number(run.main['usdToCad']) || 0,
      rateDate: typeof rateDate === 'string' ? rateDate : null,
      counts: run.counts,
      errors: [],
      ended,
      done: this.done,
      total: this.total,
    };
  }

  /** The run history with a new run first (its error list shortened). */
  #withHistory(s: RunSummary): RunSummary[] {
    return [{ ...s, errors: s.errors.slice(0, 5) }, ...this.history.slice(0, 29)];
  }

  #merge(patch: Fields): void {
    this.#fields = { ...this.#fields, ...patch };
  }
}
