import { checkPriceRounding, type PriceRounding } from '#domain/admin/price-rounding.ts';
import type { InvalidSetting } from '#domain/admin/settings.ts';
import { ok, type Result } from '#shared/result.ts';
import type { AdminDeps } from './deps.ts';

/** The step and direction the round buttons on Price for guests use. */
export class ChangePriceRounding {
  readonly #deps: Pick<AdminDeps, 'settings' | 'log'>;

  constructor(deps: Pick<AdminDeps, 'settings' | 'log'>) {
    this.#deps = deps;
  }

  execute(input: { readonly actor: string; readonly body: unknown }): Result<PriceRounding, InvalidSetting> {
    const checked = checkPriceRounding(input.body);
    if (!checked.ok) return checked;
    const value = checked.value;
    this.#deps.settings.set({ priceRounding: value });
    this.#deps.log.info('admin', `${input.actor} set prices people set to round ${value.direction} to $${value.increment.toFixed(2)}`, { ...value });
    return ok(value);
  }
}
