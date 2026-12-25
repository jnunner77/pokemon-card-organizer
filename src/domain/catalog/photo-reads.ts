import { err, ok, type Result } from '#shared/result.ts';

// The day's budget of readings with Claude: each costs about a cent, so there is a hard limit a day.

/** How many readings were made on one day (UTC). */
export interface ReadsToday {
  readonly day: string;
  readonly reads: number;
}

export type DailyLimitReached = { readonly code: 'DAILY_LIMIT_REACHED'; readonly limit: number };

/** The UTC day a time is in, as 2026-10-03. */
export const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

/** The readings made on this day: none, when what was saved is from another day (or nothing was saved). */
export function readsOn(saved: ReadsToday | null, day: string): number {
  return saved !== null && saved.day === day ? saved.reads : 0;
}

/** Count one more reading today, unless the limit is already reached. */
export function spendRead(saved: ReadsToday | null, now: Date, limit: number): Result<ReadsToday, DailyLimitReached> {
  const day = dayOf(now);
  const reads = readsOn(saved, day);
  if (reads >= limit) return err({ code: 'DAILY_LIMIT_REACHED', limit });
  return ok({ day, reads: reads + 1 });
}

export const DEFAULT_DAILY_LIMIT = 100;

/** The limit in effect: the one an administrator saved, else the server's default (CARD_READER_DAILY_LIMIT). */
export function dailyLimitNow(saved: number | null | undefined, serverDefault: number): number {
  return saved ?? serverDefault;
}

/** CARD_READER_DAILY_LIMIT, the server's default until an administrator saves a limit: 100 when unset or empty, else a whole number of readings a day, 0 meaning none at all. */
export function dailyLimitFrom(text: string | undefined): Result<number, { readonly code: 'INVALID_DAILY_LIMIT' }> {
  const t = (text ?? '').trim();
  if (t === '') return ok(DEFAULT_DAILY_LIMIT);
  return /^\d{1,6}$/.test(t) ? ok(Number(t)) : err({ code: 'INVALID_DAILY_LIMIT' });
}
