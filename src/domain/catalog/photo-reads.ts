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
