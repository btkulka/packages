// Pure helpers for Todoist's data: due dates read in a time zone and written back the way Todoist's apps do, a
// task as item_add takes it again (a restore), priorities either way round, the productivity stats summarized, and
// a task's address. No requests.

import type { TodoistDue, TodoistStatsReply, TodoistTask } from "./types.js";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const dayIn = (d: Date, timeZone?: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const clockIn = (d: Date, timeZone?: string) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);

/** Today as YYYY-MM-DD in a time zone (default this runtime's). */
export const todayIn = (timeZone?: string, now: Date = new Date()): string => dayIn(now, timeZone);

/**
 * A due date's day and time (HH:MM, when it has one) in a time zone (default this runtime's). A date with a Z or an
 * offset is a fixed instant, shown in the zone; one without is wall-clock and stays as written.
 */
export function dueAt(due: TodoistDue, timeZone?: string): { day: string; time?: string } {
  const at = due.datetime ?? (due.date.length > 10 ? due.date : undefined);
  if (!at) return { day: due.date };
  if (/(Z|[+-]\d\d:\d\d)$/.test(at)) {
    const d = new Date(at);
    return { day: dayIn(d, timeZone), time: clockIn(d, timeZone) };
  }
  return { day: at.slice(0, 10), time: at.slice(11, 16) };
}

/**
 * The `due` of a move to another day, the way Todoist's own apps reschedule: the time stays, and a recurring task
 * keeps its words ("every fri") and goes on recurring from there. Throws for a day that isn't YYYY-MM-DD.
 */
export function moveDue(day: string, due: TodoistDue | null | undefined, timeZone?: string): Record<string, unknown> {
  if (!ISO_DAY.test(day)) throw new RangeError(`A day is like 2026-10-30, not ${day}.`);
  const time = due ? dueAt(due, timeZone).time : undefined;
  const date = time ? `${day}T${time}:00` : day;
  return due?.is_recurring ? { date, string: due.string, lang: due.lang, is_recurring: true } : { date };
}

/** A due date as item_add takes it back: its date as it was (its words alone would be read again, from today), a recurring one's words with it. */
export function restoreDue(due: TodoistDue): Record<string, unknown> {
  return {
    date: due.datetime ?? due.date,
    ...(due.timezone ? { timezone: due.timezone } : {}),
    ...(due.is_recurring ? { string: due.string, lang: due.lang, is_recurring: true } : {}),
  };
}

/** item_add's arguments for a task as it was, less where it goes (project_id, section_id, parent_id are the caller's). */
export function restoreArgs(t: TodoistTask): Record<string, unknown> {
  return {
    content: t.content,
    description: t.description ?? "",
    labels: t.labels ?? [],
    priority: t.priority,
    ...(t.due ? { due: restoreDue(t.due) } : {}),
    ...(t.deadline ? { deadline: { date: t.deadline.date } } : {}),
    ...(t.duration ? { duration: t.duration } : {}),
    ...(t.child_order !== undefined ? { child_order: t.child_order } : {}),
  };
}

/** P1 to P4, as Todoist's apps show it (1 the most urgent), from the API's 4 to 1. */
export const displayPriority = (apiPriority: number): 1 | 2 | 3 | 4 => (5 - Math.min(4, Math.max(1, Math.round(apiPriority || 1)))) as 1 | 2 | 3 | 4;

/** The API's priority (4 the most urgent) from P1 to P4. Throws for anything else. */
export function apiPriority(display: number): number {
  if (![1, 2, 3, 4].includes(display)) throw new RangeError("Priority is 1 (P1) to 4 (none).");
  return 5 - display;
}

/** The productivity stats in the shape Benhäus's charts read (TodoistStats): days and weeks oldest first, goals, streaks, karma. */
export interface TodoistStatsSummary {
  days: { date: string; done: number }[];
  weeks: { from: string; to: string; done: number }[];
  dailyGoal: number;
  weeklyGoal: number;
  streak: number;
  bestStreak: number;
  karma: number;
  karmaTrend: string;
  completedEver: number;
}

export function summarizeStats(s: TodoistStatsReply): TodoistStatsSummary {
  return {
    days: [...(s.days_items ?? [])].sort((a, b) => a.date.localeCompare(b.date)).map((d) => ({ date: d.date, done: d.total_completed })),
    weeks: [...(s.week_items ?? [])].sort((a, b) => a.from.localeCompare(b.from)).map((w) => ({ from: w.from, to: w.to, done: w.total_completed })),
    dailyGoal: s.goals?.daily_goal ?? 0,
    weeklyGoal: s.goals?.weekly_goal ?? 0,
    streak: s.goals?.current_daily_streak?.count ?? 0,
    bestStreak: s.goals?.max_daily_streak?.count ?? 0,
    karma: s.karma ?? 0,
    karmaTrend: s.karma_trend ?? "",
    completedEver: s.completed_count ?? 0,
  };
}

/** One more done today (and this week, and ever), for showing a completion before Todoist's stats are read again. */
export function countCompletion(s: TodoistStatsSummary, today: string): TodoistStatsSummary {
  return {
    ...s,
    days: s.days.map((d) => (d.date === today ? { ...d, done: d.done + 1 } : d)),
    weeks: s.weeks.map((w) => (w.from <= today && today <= w.to ? { ...w, done: w.done + 1 } : w)),
    completedEver: s.completedEver + 1,
  };
}

/** The task in Todoist's web app. */
export const taskUrl = (id: string): string => `https://app.todoist.com/app/task/${encodeURIComponent(id)}`;
