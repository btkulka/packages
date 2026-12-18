// Days and wall times in a named IANA time zone, through Intl (browser-safe). "Today" is always
// read in an explicit zone: the caller's, or this runtime's own when none is given.

import { addDays, dayMs, isDay } from "./days.js";

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

/** This runtime's own time zone ("America/Chicago"), or "UTC" when it can't say. */
export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Whether Intl knows a time zone name. */
export function isZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz) return false;
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

/** The wall clock an instant reads in tz, as UTC-based ms (so the difference to the instant is the offset). */
function wallMs(t: number, tz: string): number {
  const parts = formatter(tz).formatToParts(new Date(t));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
}

/** A zone's offset from UTC at an instant, in minutes (Chicago in winter: -360). */
export function zoneOffset(at: Date | number, tz: string): number {
  const t = toMs(at);
  const whole = Math.floor(t / 1000) * 1000;
  return Math.round((wallMs(whole, tz) - whole) / 60_000);
}

function toMs(at: Date | number | string): number {
  const t = at instanceof Date ? at.getTime() : typeof at === "number" ? at : Date.parse(at);
  if (!Number.isFinite(t)) throw new RangeError(`Not an instant: ${String(at)}`);
  return t;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

function wallString(w: number, seconds: boolean): string {
  const d = new Date(w);
  const s = `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
  return seconds ? `${s}:${pad2(d.getUTCSeconds())}` : s;
}

const WALL_ONLY = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

/**
 * The day an instant falls on in tz (default: this runtime's zone). Takes a Date, epoch ms or an
 * ISO timestamp ("2026-12-18T03:00:00Z" is Dec 17 in Chicago). Text that already is a day, or a wall
 * time with no offset ("2026-12-17T21:00"), is its own day and passes through unconverted.
 */
export function dayOf(at: Date | number | string, tz: string = localZone()): string {
  if (typeof at === "string") {
    const s = at.trim();
    if (isDay(s)) return s;
    const m = WALL_ONLY.exec(s);
    if (m && isDay(m[1])) return m[1];
  }
  return wallString(wallMs(Math.floor(toMs(at) / 1000) * 1000, tz), false).slice(0, 10);
}

/** Today in tz (default: this runtime's zone). `now` is for tests and rehearsals. */
export function today(tz: string = localZone(), now: Date | number = Date.now()): string {
  return dayOf(now, tz);
}

const WALL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * A wall time in tz to its instant: "2026-12-17" (its midnight), "2026-12-17T21:00" or
 * "2026-12-17T21:00:30". Around a daylight-saving change it does what a clock on the wall would:
 * a time that never happens (2:30 the morning clocks spring forward) is read an hour on (3:30),
 * and a time that happens twice (1:30 the morning they fall back) is the first one.
 */
export function zonedToUtc(wall: string, tz: string): Date {
  const m = WALL_RE.exec(wall.trim());
  if (!m || !isDay(`${m[1]}-${m[2]}-${m[3]}`)) throw new RangeError(`Not a date or wall time: ${JSON.stringify(wall)}. Use 2026-12-17 or 2026-12-17T21:00.`);
  const h = Number(m[4] ?? 0);
  const min = Number(m[5] ?? 0);
  const s = Number(m[6] ?? 0);
  if (h > 23 || min > 59 || s > 59) throw new RangeError(`Not a wall time: ${JSON.stringify(wall)}.`);
  const w = Date.UTC(+m[1], +m[2] - 1, +m[3], h, min, s);
  // The offsets a day either side; zone changes are never closer together than that.
  const before = wallMs(w - 86_400_000, tz) - (w - 86_400_000);
  const after = wallMs(w + 86_400_000, tz) - (w + 86_400_000);
  const fits = [w - before, w - after].filter((t) => wallMs(t, tz) === w);
  if (fits.length) return new Date(Math.min(...fits));
  // In a gap: read it with the offset from before the change, which lands as far past the gap.
  return new Date(w - before);
}

/** An instant as the wall time it reads in tz: "2026-12-17T21:00" (with seconds when asked). */
export function utcToZoned(at: Date | number | string, tz: string, opts: { seconds?: boolean } = {}): string {
  return wallString(wallMs(Math.floor(toMs(at) / 1000) * 1000, tz), !!opts.seconds);
}

/**
 * The instants a day starts and ends in tz: [start, end), end being the next day's start. A day is
 * 23 or 25 hours long across a daylight-saving change, and starts at 1:00 where midnight is skipped.
 */
export function dayBounds(day: string, tz: string): { start: Date; end: Date } {
  dayMs(day);
  return { start: zonedToUtc(day, tz), end: zonedToUtc(addDays(day, 1), tz) };
}
