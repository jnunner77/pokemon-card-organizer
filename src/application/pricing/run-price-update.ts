import { cardLabel } from '#domain/catalog/details.ts';
import { needsPicture } from '#domain/pricing/pictures.ts';
import { isPricedCard } from '#domain/pricing/priced-card.ts';
import { capital, type CardOutcome, type RunReason, runName, type RunScope, type RunSummary, zeroCounts } from '#domain/pricing/run.ts';
import { RunProgress } from '#domain/pricing/run-progress.ts';
import { SiteBreaker } from '#domain/pricing/site-breaker.ts';
import { messageOf } from '../catalog/errors.ts';
import { safely } from '../safely.ts';
import type { CheckStalledRun } from './check-stalled-run.ts';
import { cardNow } from './change-priced-card.ts';
import { changeRuns, type RunSession, saveProgress } from './current-run.ts';
import type { ExchangeRate } from './exchange-rate.ts';
import type { PictureCard } from './picture-card.ts';
import type { PriceCard } from './price-card.ts';
import type { PriceSchedule } from './price-schedule.ts';
import type { PriceSources } from './price-sources.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

export interface RunParts {
  readonly sources: PriceSources;
  readonly schedule: PriceSchedule;
  readonly exchange: ExchangeRate;
  readonly priceCard: PriceCard;
  readonly pictures: PictureCard;
  readonly checkStalled: CheckStalledRun;
}

/** The daily run: every card (or those needing a picture), one at a time. */
export class RunPriceUpdate {
  readonly #deps: PriceUpdateDeps;
  readonly #parts: RunParts;

  constructor(deps: PriceUpdateDeps, parts: RunParts) {
    this.#deps = deps;
    this.#parts = parts;
  }

  /**
   * Update every card (`scope`: what to update; `force`: ask the databases again even about cards
   * they were asked about this week). A second call while one is running joins it.
   */
  execute(reason: RunReason, scope: RunScope = 'all', force = false): Promise<RunSummary> {
    const { current } = this.#deps;
    if (current.promise) return current.promise;
    // #run is synchronous up to its first wait: the state says it's running before this returns.
    const p: Promise<RunSummary> = this.#run(reason, scope, force).finally(() => {
      if (current.promise === p) current.promise = null;
    });
    current.promise = p;
    return p;
  }

  async #run(reason: RunReason, scope: RunScope, force: boolean): Promise<RunSummary> {
    const deps = this.#deps;
    const { sources, schedule, exchange, priceCard, pictures, checkStalled } = this.#parts;
    const { current, log, clock } = deps;
    const gen = ++current.generation;
    // False once the run is stopped (stop, shutdown): it then ends without writing anything.
    const live = () => current.generation === gen;
    const startedAt = clock.now().toISOString();
    const date = schedule.today();
    const name = runName(scope);
    // A picture update only visits the cards that need one.
    const ids = deps.ledger
      .cards()
      .filter(({ card }) => scope !== 'pictures' || (isPricedCard(card) && needsPicture(card, (id) => deps.pictures.has(id))))
      .map((c) => c.id);
    changeRuns(deps, (runs) => runs.start({ startedAt, reason, scope, total: ids.length }));
    const progress = new RunProgress(clock.now().getTime(), scope === 'pictures' ? null : 'getting the exchange rate from the Bank of Canada');
    current.progress = progress;
    const cancel = deps.scheduler.every(Math.min(30_000, Math.max(1000, deps.stallMs / 4)), () => {
      if (!live()) return;
      safely(log, 'pricing', `Checking the ${name} for progress`, () => {
        if (progress.unsaved) saveProgress(deps, false);
        checkStalled.execute();
      });
    });
    current.cancelWatchdog = cancel;
    const { rate, rateDate } = scope === 'pictures' ? exchange.savedRate() : await exchange.rate();
    const counts = zeroCounts();
    const errors: RunSummary['errors'] = [];
    let done = 0;
    let failure: unknown = null;
    // A site that keeps failing (down, or refusing the token) is left alone for the rest of the run.
    deps.catalog?.reset();
    deps.tcgcsv?.reset();
    deps.tcgcsvJapanese?.reset();
    const session: RunSession = { scope, force, guide: null, breaker: new SiteBreaker(deps.breakerAfter) };
    if (live()) {
      current.counts = counts;
      current.session = session;
    }
    // PriceCharting's whole price guide in one call, instead of one call per card.
    if (scope !== 'pictures' && deps.pricecharting?.ready && !sources.siteOut('pricecharting')) {
      progress.step = "downloading PriceCharting's price guide";
      session.guide = await sources
        .ask('pricecharting', () => sources.pricecharting().priceGuide())
        .catch((err: unknown) => {
          log.warn('pricing', `Couldn't download PriceCharting's price guide, so each card is asked about on its own: ${messageOf(err)}`);
          return null;
        });
    }
    log.info('pricing', `${capital(name)} started (${reason}${scope === 'all' ? '' : `, ${scope} only`}) for ${ids.length} cards${scope === 'pictures' ? '' : ` at US$1 = C$${rate}`}`, { reason, scope, cards: ids.length, rate });
    try {
      for (const id of ids) {
        if (!live()) break;
        const card = cardNow(deps, id);
        let outcome: CardOutcome = 'skipped';
        if (card) {
          this.#started(progress, cardLabel(card));
          try {
            if (scope === 'pictures') {
              outcome = await pictures.updatePicture(id);
            } else {
              // Blanks first, release date included (it only asks TCGdex about cards with blanks, at
              // most once a week each, unless the person asked for everything): a known set helps
              // find the right product.
              progress.step = 'filling in its details from TCGdex';
              if (deps.details && scope === 'all') await deps.details.execute({ cardId: id, force: session.force }).catch(() => {});
              progress.step = 'pricing it';
              outcome = await priceCard.updateCard(id, rate);
            }
          } catch (err) {
            outcome = 'failed';
            log.error('pricing', `${capital(name)} for ${cardLabel(card)} failed: ${messageOf(err)}`);
          }
          if (!live()) break;
          const after = cardNow(deps, id);
          if (outcome === 'failed' || outcome === 'noPrice') errors.push({ card: cardLabel(card), error: after?.pricing?.error ?? 'Failed' });
          if (outcome === 'noPicture') errors.push({ card: cardLabel(card), error: 'No picture found in the card databases or on TCGplayer.' });
        }
        counts[outcome]++;
        ++done;
        saveProgress(deps, false, done);
        if (outcome !== 'skipped' && outcome !== 'off') {
          progress.step = 'pausing between cards';
          await (deps.delayMs ? deps.scheduler.pause(deps.delayMs) : Promise.resolve());
        }
      }
    } catch (err) {
      failure = err;
    } finally {
      cancel();
    }
    const sitesOut = session.breaker.out();
    const summary: RunSummary = { reason, scope, date, startedAt, finishedAt: clock.now().toISOString(), rate, rateDate, counts, errors: errors.slice(0, 30), ...(Object.keys(sitesOut).length ? { sitesOut } : {}) };
    // Stopped (or the server shutting down): stopping or interrupting already wrote down how far it got.
    if (!live()) return { ...summary, ended: 'stopped', done, total: ids.length };
    saveProgress(deps, true);
    const step = progress.step;
    current.progress = null;
    current.session = null;
    current.counts = null;
    if (failure) return this.#failed({ summary, failure, step, done, total: ids.length, scope });
    changeRuns(deps, (runs) => runs.finished(done, summary));
    const lvl = counts.failed ? 'warn' : 'info';
    if (scope === 'pictures') log[lvl]('pricing', `Picture update finished: ${counts.updated} pictured, ${counts.noPicture} without a picture, ${counts.failed} failed`, { ...counts });
    else {
      log[lvl]('pricing', `${capital(name)} finished${scope === 'prices' ? ' (prices only)' : ''}: ${counts.updated} updated, ${counts.needsMatch} need a match, ${counts.noPrice} without a price, ${counts.failed} failed`, { ...counts, tripped: Object.keys(sitesOut) });
      schedule.pricesChanged();
    }
    return summary;
  }

  /** Write down a run that stopped with an error partway. */
  #failed({ summary, failure, step, done, total, scope }: { summary: RunSummary; failure: unknown; step: string | null; done: number; total: number; scope: RunScope }): RunSummary {
    const deps = this.#deps;
    const name = runName(scope);
    const failed: RunSummary = { ...summary, ended: 'failed', done, total };
    changeRuns(deps, (runs) => {
      const problem = runs.failureProblem({ scope, startedAt: summary.startedAt, reason: summary.reason, done, total, error: messageOf(failure), step, at: deps.clock.now().toISOString() });
      const trace = failure instanceof Error && failure.stack ? failure.stack : messageOf(failure);
      deps.log.error('pricing', `${capital(name)} failed after ${done} of ${total} cards${problem.card ? ` (on ${problem.card})` : ''}: ${trace}`, { done, total });
      runs.failed(done, failed, problem);
    });
    return failed;
  }

  /** A card started: progress, so the run isn't stalled (and if it had been, it moved on). */
  #started(progress: RunProgress, card: string): void {
    const deps = this.#deps;
    const now = deps.clock.now();
    progress.started(card, now);
    const shown = progress.shown;
    if (progress.moveOn() && shown) {
      const runs = deps.runs.load();
      const moved = runs.movedOn(shown, now.toISOString());
      if (moved) {
        deps.log.info('pricing', `Price update moved on after stalling on ${moved.card ?? 'a card'}`);
        deps.runs.save(runs);
        progress.saved(deps.clock.now().getTime());
        return;
      }
    }
    saveProgress(deps, false);
  }
}
