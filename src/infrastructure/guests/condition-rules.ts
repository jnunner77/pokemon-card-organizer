import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import type { ConditionRules } from '#application/guests/ports.ts';
import type { CardRecord } from '#domain/guests/guest-card.ts';

// The page's own condition adjustment (public/condition.js), run here so guests see the value the
// ledger shows. Loaded once, on first use.

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../public/condition.js');

type Fields = Readonly<Record<string, unknown>>;
type Adjust = (card: CardRecord, price: Fields, settings: Fields | undefined) => unknown;

export class PageConditionRules implements ConditionRules {
  #adjust: Adjust | null = null;

  adjust(card: CardRecord, price: Fields, settings: Fields | undefined): number | null {
    const v = (this.#adjust ??= this.#load())(card, price, settings);
    return typeof v === 'number' ? v : null;
  }

  #load(): Adjust {
    const sandbox: { window: Record<string, unknown> } = { window: {} };
    vm.runInNewContext(fs.readFileSync(SCRIPT, 'utf8'), sandbox);
    const rules = sandbox.window['BinderCondition'];
    const fn: unknown = typeof rules === 'object' && rules !== null && 'adjust' in rules ? rules.adjust : undefined;
    if (typeof fn !== 'function') throw new Error('public/condition.js has no BinderCondition.adjust');
    return (card, price, settings) => Reflect.apply(fn, rules, [card, price, settings]);
  }
}
