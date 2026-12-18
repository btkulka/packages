// Calendar days as "YYYY-MM-DD" strings. The arithmetic runs on UTC midnights, where every day is
// 24 hours long, so no daylight-saving change can move a day. Nothing here reads a clock or a zone;
// zone.ts does that.

/** 0 Sunday … 6 Saturday: the weekday a week starts on. */
export type WeekStart = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const DAY_MS = 86_400_000;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LEADING_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/;

const pad2 = (n: number) => String(n).padStart(2, "0");

/** UTC midnight of a day, in ms. Throws on anything that isn't YYYY-MM-DD. */
export function dayMs(day: string): number {
  const m = DAY_RE.exec(day);
  const t = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : Number.NaN;
  const d = new Date(t);
  if (!m || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new RangeError(`Not a day: ${JSON.stringify(day)}. Use YYYY-MM-DD.`);
  return t;
}

/** The day a UTC-midnight-based ms value falls on (the inverse of dayMs). */
function fromMs(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** The day for a year, month (1-12) and day of month, or undefined when that day doesn't exist. */
export function makeDay(year: number, month: number, day: number): string | undefined {
  if (![year, month, day].every(Number.isInteger) || year < 1000 || year > 9999) return undefined;
  const s = `${year}-${pad2(month)}-${pad2(day)}`;
  return isDay(s) ? s : undefined;
}

/** A YYYY-MM-DD that is a real calendar day ("2026-02-30" is not). */
export function isDay(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = DAY_RE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/**
 * The day written at the start of some text, or undefined: "2026-12-17", or the date part of
 * "2026-12-17T21:00" or "2026-12-17 21:00:00Z" as written (no zone conversion: for the day an
 * instant falls on somewhere, use dayOf). Surrounding space is ignored; impossible days are refused.
 */
export function parseDay(input: unknown): string | undefined {
  if (typeof input !== "string") return undefined;
  const m = LEADING_DAY_RE.exec(input.trim());
  if (!m) return undefined;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  return isDay(day) ? day : undefined;
}

/** The day n days on (n may be negative). */
export function addDays(day: string, n: number): string {
  return fromMs(dayMs(day) + Math.trunc(n) * DAY_MS);
}

/**
 * The day n months on, its day of month held to the new month's length: Jan 31 plus one month is
 * Feb 28 (29 in a leap year).
 */
export function addMonths(day: string, n: number): string {
  const d = new Date(dayMs(day));
  const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + Math.trunc(n), 1);
  const t = new Date(target);
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return fromMs(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), Math.min(d.getUTCDate(), last)));
}

/** Whole days from `from` to `to`: positive when `to` is later (tomorrow is 1, yesterday -1). */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayMs(to) - dayMs(from)) / DAY_MS);
}

/** 0 Sunday … 6 Saturday. */
export function weekday(day: string): number {
  return new Date(dayMs(day)).getUTCDay();
}

/** The first day of the week holding `day`; weeks start on `start` (0 Sunday, the default; 1 Monday). */
export function weekStart(day: string, start: WeekStart = 0): string {
  return addDays(day, -((weekday(day) - start + 7) % 7));
}

/** The last day of the week holding `day`. */
export function weekEnd(day: string, start: WeekStart = 0): string {
  return addDays(weekStart(day, start), 6);
}

/** The seven weekdays (0 Sunday … 6 Saturday) in the order a week starting on `start` shows them. */
export function weekdayOrder(start: WeekStart = 0): number[] {
  return Array.from({ length: 7 }, (_, i) => (start + i) % 7);
}

/** The first of the month holding `day`. */
export function monthStart(day: string): string {
  dayMs(day);
  return `${day.slice(0, 7)}-01`;
}

/** The last day of the month holding `day`. */
export function monthEnd(day: string): string {
  const d = new Date(dayMs(day));
  return fromMs(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
}

/** How many days the month holding `day` has. */
export function daysInMonth(day: string): number {
  return +monthEnd(day).slice(8, 10);
}

/** Every day from `from` to `to`, both included; empty when `to` is before `from`. */
export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  const end = dayMs(to);
  for (let t = dayMs(from); t <= end; t += DAY_MS) out.push(fromMs(t));
  return out;
}
