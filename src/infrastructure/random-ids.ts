import crypto from 'node:crypto';
import type { IdGenerator } from '#application/ports.ts';

/** 128-bit random ids as 32 hex characters (photo ids). */
export class RandomHexIds implements IdGenerator {
  next(): string {
    return crypto.randomBytes(16).toString('hex');
  }
}

/** 64-bit random ids as 16 hex characters (binders and cards the server makes). */
export class RandomShortIds implements IdGenerator {
  next(): string {
    return crypto.randomBytes(8).toString('hex');
  }
}

/** Price entries' ids: a random part and the time, in base 36. */
export class PriceEntryIds implements IdGenerator {
  next(): string {
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);
  }
}
