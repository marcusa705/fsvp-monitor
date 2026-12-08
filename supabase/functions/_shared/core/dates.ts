/** Date helpers that work on plain YYYY-MM-DD strings in UTC (no timezone drift). */

export const DAY_MS = 86_400_000;

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseIsoDate(s: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`Invalid date: ${s}`);
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date: ${s}`);
  return d;
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((parseIsoDate(to).getTime() - parseIsoDate(from).getTime()) / DAY_MS);
}

export function addDays(date: string, n: number): string {
  return isoDate(new Date(parseIsoDate(date).getTime() + n * DAY_MS));
}

export function addYears(date: string, n: number): string {
  const d = parseIsoDate(date);
  d.setUTCFullYear(d.getUTCFullYear() + n);
  return isoDate(d);
}

/** Age of an event in years relative to `today`; null dates are treated as recent. */
export function ageYears(eventDate: string | null, today: string): number {
  if (!eventDate) return 0;
  return daysBetween(eventDate, today) / 365.25;
}

/** Normalise the many date shapes FDA feeds use (YYYYMMDD, ISO, US) to YYYY-MM-DD. */
export function normalizeFdaDate(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : isoDate(d);
}
