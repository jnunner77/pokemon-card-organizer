import { err, ok, type Result } from '#shared/result.ts';
import { SourceUnavailable } from '../catalog/ports.ts';

// Why a price source didn't give what was asked. The adapters reject with these; the use cases
// answer with a Result error.

/** The product no longer exists on the site (PriceCharting answers "No such product"): the card is matched again. */
export class ProductGone extends SourceUnavailable {}
/** The site refuses our requests (401 or 403), as PriceCharting does a token it doesn't know: the update stops asking it. */
export class SourceRefused extends SourceUnavailable {}
/** The token is missing: PriceCharting isn't asked. */
export class NoToken extends SourceUnavailable {}
/**
 * A site isn't being asked for now: it said too many requests (a cool-down), it kept failing (the
 * circuit breaker), or today's call budget is spent. A SourceRefused, so a running update stops
 * asking it and prices from the other sources meanwhile.
 */
export class SourcePaused extends SourceRefused {}
/** The site isn't being asked: PriceCharting without its token, or a site refusing or failing during this update. */
export class SiteOut extends SourceUnavailable {}

export type PriceSourceFailure = {
  readonly code: 'PRODUCT_GONE' | 'SOURCE_REFUSED' | 'NO_TOKEN' | 'SITE_OUT' | 'SOURCE_UNAVAILABLE';
  readonly message: string;
};

/** The failure a price source's error means; anything that isn't one is thrown on. */
export function priceSourceFailure(error: unknown): PriceSourceFailure {
  if (!(error instanceof SourceUnavailable)) throw error;
  const { message } = error;
  if (error instanceof ProductGone) return { code: 'PRODUCT_GONE', message };
  // A pause is a refusal too: it's told apart first.
  if (error instanceof SourcePaused || error instanceof SiteOut) return { code: 'SITE_OUT', message };
  if (error instanceof SourceRefused) return { code: 'SOURCE_REFUSED', message };
  if (error instanceof NoToken) return { code: 'NO_TOKEN', message };
  return { code: 'SOURCE_UNAVAILABLE', message };
}

/** What a price source answers, or why it didn't. */
export async function fromPriceSource<T>(work: () => Promise<T>): Promise<Result<T, PriceSourceFailure>> {
  try {
    return ok(await work());
  } catch (error) {
    return err(priceSourceFailure(error));
  }
}
