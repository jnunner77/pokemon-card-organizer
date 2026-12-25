import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import type { PriceMethod, PriceMethodName } from '#domain/admin/settings.ts';
import type { BlendResult, PriceBlend, PricePreference, PriceQuotes } from '#domain/pricing/price-method.ts';

// How a card's daily price is worked out from its sources (public/blend.js): one script, run by
// the page and here, so the daily update, the history rebuild and the page's "Fix past daily
// prices" always agree. Loaded once, on first use.

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../public/blend.js');

interface Script {
  price(quotes: PriceQuotes, method?: Partial<PriceMethod> | null, prefer?: PricePreference | null): BlendResult | null;
  settings(saved?: Partial<PriceMethod> | null): PriceMethod;
  readonly METHODS: Readonly<Record<PriceMethodName, string>>;
}

const isScript = (v: unknown): v is Script =>
  typeof v === 'object' && v !== null && 'price' in v && typeof v.price === 'function' && 'settings' in v && typeof v.settings === 'function' && 'METHODS' in v && typeof v.METHODS === 'object';

let loaded: Script | null = null;

function script(): Script {
  if (!loaded) {
    const sandbox: { window: Record<string, unknown> } = { window: {} };
    vm.runInNewContext(fs.readFileSync(SCRIPT, 'utf8'), sandbox);
    const api = sandbox.window['BinderBlend'];
    if (!isScript(api)) throw new Error('public/blend.js has no BinderBlend');
    loaded = api;
  }
  return loaded;
}

export class PagePriceBlend implements PriceBlend {
  price(quotes: PriceQuotes, method?: Partial<PriceMethod> | null, prefer?: PricePreference | null): BlendResult | null {
    return script().price(quotes, method, prefer);
  }

  settings(saved?: Partial<PriceMethod> | null): PriceMethod {
    return script().settings(saved);
  }

  get names(): Readonly<Record<PriceMethodName, string>> {
    return script().METHODS;
  }
}
