// Days and hours in the ledger's time zone, and the weeks old price entries are thinned by.

/** The date (YYYY-MM-DD) of `at` in `timeZone`. */
export const dayIn = (timeZone: string, at: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);

/** The hour (0-23) of `at` in `timeZone`. */
export const hourIn = (timeZone: string, at: Date): number => Number(new Intl.DateTimeFormat('en-CA', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(at));

/** Monday of the week a YYYY-MM-DD date falls in. */
export function weekOf(date: string): string {
  const t = Date.parse(`${date}T12:00:00Z`);
  if (Number.isNaN(t)) return '';
  const day = (new Date(t).getUTCDay() + 6) % 7;
  return new Date(t - day * 86_400_000).toISOString().slice(0, 10);
}

/** The first day whose daily price entries are all kept, `keepDays` before `today`. */
export const keepFrom = (today: string, keepDays: number, timeZone: string): string => dayIn(timeZone, new Date(Date.parse(`${today}T12:00:00Z`) - keepDays * 86_400_000));
