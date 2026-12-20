const DAY_MS = 86_400_000;

/** A real calendar day written `YYYY-MM-DD` ("2026-13-01" and "2026-02-30" aren't). */
export function isCalendarDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const ms = Date.parse(s);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

/** UTC calendar date `YYYY-MM-DD` (Enable Banking assumes UTC for date params). */
export function utcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Local calendar date `YYYY-MM-DD` (used for daily balance snapshots). */
export function localDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

export function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / DAY_MS);
}
