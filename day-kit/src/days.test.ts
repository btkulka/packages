import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, addMonths, dayMs, dayRange, daysBetween, daysInMonth, isDay, makeDay, monthEnd, monthStart, parseDay, weekday, weekdayOrder, weekEnd, weekStart } from "./days.js";

test("isDay takes only real YYYY-MM-DD days", () => {
  for (const d of ["2026-12-17", "2024-02-29", "2000-02-29", "1999-12-31"]) assert.equal(isDay(d), true, d);
  for (const d of ["2026-02-29", "1900-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "2026-12-7", "2026-12-17T00:00", " 2026-12-17", "", null, 20261217]) {
    assert.equal(isDay(d), false, String(d));
  }
});

test("parseDay reads the day at the start of a date or timestamp, as written", () => {
  assert.equal(parseDay("2026-12-17"), "2026-12-17");
  assert.equal(parseDay("  2026-12-17 "), "2026-12-17");
  assert.equal(parseDay("2026-12-17T23:30:00Z"), "2026-12-17");
  assert.equal(parseDay("2026-12-17 08:00"), "2026-12-17");
  assert.equal(parseDay("2026-02-30"), undefined);
  assert.equal(parseDay("2026-12-17x"), undefined);
  assert.equal(parseDay("Dec 17"), undefined);
  assert.equal(parseDay(undefined), undefined);
});

test("makeDay builds a day from its parts, or nothing for one that doesn't exist", () => {
  assert.equal(makeDay(2026, 3, 8), "2026-03-08");
  assert.equal(makeDay(2024, 2, 29), "2024-02-29");
  assert.equal(makeDay(2026, 2, 29), undefined);
  assert.equal(makeDay(2026, 13, 1), undefined);
  assert.equal(makeDay(26, 1, 1), undefined);
  assert.equal(makeDay(2026, 1.5, 1), undefined);
});

test("the math functions refuse what isn't a day rather than answer NaN", () => {
  assert.throws(() => addDays("12/17/2026", 1), RangeError);
  assert.throws(() => daysBetween("2026-12-17", "soon"), RangeError);
  assert.throws(() => monthStart("2026-12"), RangeError);
  assert.throws(() => addDays("2026-02-30", 1), RangeError);
});

test("addDays crosses months, years, leap days and both DST changes as plain days", () => {
  assert.equal(addDays("2026-12-17", 0), "2026-12-17");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(addDays("2024-02-28", 1), "2024-02-29");
  assert.equal(addDays("2026-02-28", 1), "2026-03-01");
  assert.equal(addDays("2026-03-07", 1), "2026-03-08"); // US spring forward
  assert.equal(addDays("2026-03-08", 1), "2026-03-09");
  assert.equal(addDays("2026-10-31", 1), "2026-11-01"); // US fall back
  assert.equal(addDays("2026-11-01", 1), "2026-11-02");
  assert.equal(addDays("2026-01-01", 365), "2027-01-01");
  assert.equal(addDays("2024-01-01", 366), "2025-01-01");
});

test("addDays works the same whatever this process's zone is (no local clock involved)", () => {
  // Every day across 2026 in a row, one at a time, matches the jump of n at once.
  let d = "2026-01-01";
  for (let i = 1; i <= 365; i++) {
    d = addDays(d, 1);
    assert.equal(d, addDays("2026-01-01", i));
  }
  assert.equal(d, "2027-01-01");
});

test("addMonths holds the day of month to the new month's length", () => {
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2024-01-31", 1), "2024-02-29");
  assert.equal(addMonths("2026-03-31", -1), "2026-02-28");
  assert.equal(addMonths("2026-05-31", 1), "2026-06-30");
  assert.equal(addMonths("2026-12-17", 1), "2027-01-17");
  assert.equal(addMonths("2026-01-15", -1), "2025-12-15");
  assert.equal(addMonths("2026-12-17", 12), "2027-12-17");
  assert.equal(addMonths("2024-02-29", 12), "2025-02-28");
  assert.equal(addMonths("2026-12-17", 0), "2026-12-17");
});

test("daysBetween counts from `from` to `to`, across DST and leap years", () => {
  assert.equal(daysBetween("2026-12-17", "2026-12-18"), 1);
  assert.equal(daysBetween("2026-12-18", "2026-12-17"), -1);
  assert.equal(daysBetween("2026-12-17", "2026-12-17"), 0);
  assert.equal(daysBetween("2026-03-01", "2026-03-31"), 30);
  assert.equal(daysBetween("2026-10-25", "2026-11-08"), 14);
  assert.equal(daysBetween("2024-01-01", "2025-01-01"), 366);
  assert.equal(daysBetween("2026-12-17", addDays("2026-12-17", 1000)), 1000);
});

test("weekday is 0 Sunday … 6 Saturday", () => {
  assert.equal(weekday("2026-12-13"), 0);
  assert.equal(weekday("2026-12-17"), 4);
  assert.equal(weekday("2026-12-19"), 6);
  assert.equal(weekday("2000-01-01"), 6);
});

test("weekStart and weekEnd on any start day", () => {
  // Thu 17 Dec 2026.
  assert.equal(weekStart("2026-12-17"), "2026-12-13");
  assert.equal(weekEnd("2026-12-17"), "2026-12-19");
  assert.equal(weekStart("2026-12-17", 1), "2026-12-14");
  assert.equal(weekEnd("2026-12-17", 1), "2026-12-20");
  assert.equal(weekStart("2026-12-17", 4), "2026-12-17");
  assert.equal(weekStart("2026-12-17", 5), "2026-12-11");
  assert.equal(weekStart("2026-12-17", 6), "2026-12-12");
  // A day that is the start, and the day before one.
  assert.equal(weekStart("2026-12-13"), "2026-12-13");
  assert.equal(weekStart("2026-12-13", 1), "2026-12-07");
  assert.equal(weekStart("2026-12-14", 1), "2026-12-14");
  // Across a year and a DST change.
  assert.equal(weekStart("2027-01-01", 1), "2026-12-28");
  assert.equal(weekStart("2026-11-03"), "2026-11-01");
  for (const s of [0, 1, 2, 3, 4, 5, 6] as const) {
    for (const d of dayRange("2026-12-01", "2026-12-14")) {
      const ws = weekStart(d, s);
      assert.equal(weekday(ws), s);
      assert.ok(daysBetween(ws, d) >= 0 && daysBetween(ws, d) < 7);
      assert.equal(daysBetween(ws, weekEnd(d, s)), 6);
    }
  }
});

test("weekdayOrder lists the week from its start", () => {
  assert.deepEqual(weekdayOrder(), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(weekdayOrder(1), [1, 2, 3, 4, 5, 6, 0]);
  assert.deepEqual(weekdayOrder(6), [6, 0, 1, 2, 3, 4, 5]);
});

test("month start, end and length", () => {
  assert.equal(monthStart("2026-12-17"), "2026-12-01");
  assert.equal(monthEnd("2026-12-17"), "2026-12-31");
  assert.equal(monthEnd("2026-02-10"), "2026-02-28");
  assert.equal(monthEnd("2024-02-10"), "2024-02-29");
  assert.equal(monthEnd("2026-04-30"), "2026-04-30");
  assert.equal(daysInMonth("2026-02-01"), 28);
  assert.equal(daysInMonth("2024-02-01"), 29);
  assert.equal(daysInMonth("2026-09-15"), 30);
  assert.equal(daysInMonth("2026-12-17"), 31);
});

test("dayRange is inclusive, empty when backwards", () => {
  assert.deepEqual(dayRange("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.deepEqual(dayRange("2026-12-17", "2026-12-17"), ["2026-12-17"]);
  assert.deepEqual(dayRange("2026-12-18", "2026-12-17"), []);
  assert.equal(dayRange("2026-03-01", "2026-03-31").length, 31);
  assert.equal(dayRange("2026-01-01", "2026-12-31").length, 365);
});

test("dayMs is UTC midnight, for sorting and grids", () => {
  assert.equal(dayMs("1970-01-02"), 86_400_000);
  assert.equal(new Date(dayMs("2026-12-17")).toISOString(), "2026-12-17T00:00:00.000Z");
});
