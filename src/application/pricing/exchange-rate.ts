import { Setting, type SettingId } from '#domain/settings/setting.ts';
import { documentId } from '#domain/ledger/ids.ts';
import type { InvalidDocument } from '#domain/ledger/check-document.ts';
import { ok } from '#shared/result.ts';
import { messageOf } from '../catalog/errors.ts';
import { commit } from '../ledger/commit.ts';
import type { PriceUpdateDeps } from './update-deps.ts';

export interface Rate {
  readonly rate: number;
  readonly rateDate: string | null;
}

/** The US$ to CAD exchange rate the update uses, kept in the ledger's settings. */
export class ExchangeRate {
  readonly #deps: PriceUpdateDeps;

  constructor(deps: PriceUpdateDeps) {
    this.#deps = deps;
  }

  /** The rate the last update saved (a picture update doesn't need today's). */
  savedRate(): Rate {
    const main = this.#deps.ledger.main();
    const date = main['usdToCadDate'];
    return { rate: Number(main['usdToCad']) > 0 ? Number(main['usdToCad']) : 1.37, rateDate: typeof date === 'string' ? date : null };
  }

  /** Today's Bank of Canada USD to CAD rate; if it can't be had, the last one saved. */
  async rate(): Promise<Rate> {
    const before = this.savedRate();
    try {
      const { rate, date } = await this.#deps.rates.usdToCad();
      await this.#save({ usdToCad: rate, usdToCadDate: date, usdToCadSource: 'Bank of Canada' });
      return { rate, rateDate: date };
    } catch (err) {
      this.#deps.log.warn('pricing', `Couldn't get the Bank of Canada rate, using the saved one: ${messageOf(err)}`);
      return before;
    }
  }

  async #save(patch: Readonly<Record<string, unknown>>): Promise<void> {
    const id = documentId<SettingId>('main');
    if (!id.ok) return;
    const at = this.#deps.clock.now();
    const saved = await commit<undefined, InvalidDocument>(this.#deps, async () => {
      let setting = await this.#deps.settings.findById(id.value);
      if (setting) {
        const merged = setting.merge(patch, at);
        if (!merged.ok) return merged;
      } else {
        const made = Setting.create(id.value, patch, at);
        if (!made.ok) return made;
        setting = made.value;
      }
      await this.#deps.settings.save(setting);
      return ok({ value: undefined, events: setting.pullEvents() });
    });
    if (!saved.ok) throw new Error(saved.error.message);
  }
}
