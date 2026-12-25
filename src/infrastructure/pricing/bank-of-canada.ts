import type { ExchangeRates } from '#application/pricing/ports.ts';
import { type Fetcher, get, SourceError } from '../http/get.ts';

/** The Bank of Canada's daily USD to CAD rate (published each business day around 16:30 ET). */
export class BankOfCanada implements ExchangeRates {
  readonly #fetcher: Fetcher;

  constructor(fetcher: Fetcher) {
    this.#fetcher = fetcher;
  }

  async usdToCad(): Promise<{ rate: number; date: string }> {
    const res = await get(this.#fetcher, 'https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json?recent=1');
    // Raw JSON from the Bank of Canada, typed at this boundary.
    const obs = ((await res.json()) as { observations?: { d: string; FXUSDCAD?: { v: string } }[] }).observations?.[0];
    const rate = Number(obs?.FXUSDCAD?.v);
    if (!obs || !(rate > 0.5 && rate < 5)) throw new SourceError('The Bank of Canada rate was missing or out of range');
    return { rate, date: obs.d };
  }
}
