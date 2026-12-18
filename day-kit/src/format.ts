// Days in words, in English, from the day string alone (no Intl, so the same everywhere).

import { dayMs, daysBetween } from "./days.js";

export const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const WEEKDAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
export const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

export interface FormatDayOptions {
  /** Lead with the weekday (default true). */
  weekday?: boolean;
  /** Full names: "Thursday, December 17, 2026" rather than "Thu Dec 17, 2026". */
  long?: boolean;
  /** The year: always (true), never (false, the default), or only when it isn't this one (a year, or a day in it). */
  year?: boolean | number | string;
}

/** The weekday's name: "Thu", or "Thursday" with style "long". */
export function weekdayName(day: string, style: "short" | "long" = "short"): string {
  return (style === "long" ? WEEKDAYS_LONG : WEEKDAYS_SHORT)[new Date(dayMs(day)).getUTCDay()];
}

/**
 * A day in words: "Thu Dec 17" by default; "Dec 17" without the weekday; "Thu Dec 17, 2026" with
 * the year; long, "Thursday, December 17, 2026". `year: today` shows it only for another year.
 */
export function formatDay(day: string, opts: FormatDayOptions = {}): string {
  const d = new Date(dayMs(day));
  const y = d.getUTCFullYear();
  const long = !!opts.long;
  const yr = opts.year;
  const showYear = yr === true || (typeof yr === "number" && yr !== y) || (typeof yr === "string" && Number(yr.slice(0, 4)) !== y);
  const md = `${(long ? MONTHS_LONG : MONTHS_SHORT)[d.getUTCMonth()]} ${d.getUTCDate()}`;
  const wd = opts.weekday === false ? "" : `${(long ? WEEKDAYS_LONG : WEEKDAYS_SHORT)[d.getUTCDay()]}${long ? ", " : " "}`;
  return `${wd}${md}${showYear ? `, ${y}` : ""}`;
}

/** A month in words: "Dec 2026", or "December 2026" long. Takes a day or a "YYYY-MM". */
export function formatMonth(dayOrMonth: string, opts: { long?: boolean } = {}): string {
  const s = dayOrMonth.length === 7 ? `${dayOrMonth}-01` : dayOrMonth;
  const d = new Date(dayMs(s));
  return `${(opts.long ? MONTHS_LONG : MONTHS_SHORT)[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * A day as a short label next to `today`: "Today", "Tomorrow", "Yesterday", the weekday for the
 * rest of the coming week ("Tue"), otherwise the date ("Dec 17"), with the year when it isn't today's.
 */
export function dayLabel(day: string, today: string): string {
  const n = daysBetween(today, day);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  if (n > 1 && n < 7) return weekdayName(day);
  return formatDay(day, { weekday: false, year: today });
}
