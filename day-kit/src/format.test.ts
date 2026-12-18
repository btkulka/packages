import assert from "node:assert/strict";
import { test } from "node:test";
import { dayLabel, formatDay, formatMonth, weekdayName } from "./format.js";

test("weekdayName short and long", () => {
  assert.equal(weekdayName("2026-12-17"), "Thu");
  assert.equal(weekdayName("2026-12-17", "long"), "Thursday");
  assert.equal(weekdayName("2026-12-13"), "Sun");
});

test("formatDay's shapes", () => {
  assert.equal(formatDay("2026-12-17"), "Thu Dec 17");
  assert.equal(formatDay("2026-12-17", { weekday: false }), "Dec 17");
  assert.equal(formatDay("2026-12-17", { year: true }), "Thu Dec 17, 2026");
  assert.equal(formatDay("2026-12-07", { weekday: false, year: true }), "Dec 7, 2026");
  assert.equal(formatDay("2026-12-17", { long: true, year: true }), "Thursday, December 17, 2026");
  assert.equal(formatDay("2026-12-17", { long: true }), "Thursday, December 17");
  assert.equal(formatDay("2026-12-17", { long: true, weekday: false }), "December 17");
});

test("formatDay shows the year only when it isn't this one", () => {
  assert.equal(formatDay("2026-12-17", { year: 2026 }), "Thu Dec 17");
  assert.equal(formatDay("2027-01-02", { year: 2026 }), "Sat Jan 2, 2027");
  assert.equal(formatDay("2027-01-02", { year: "2026-12-17" }), "Sat Jan 2, 2027");
  assert.equal(formatDay("2026-01-02", { year: "2026-12-17" }), "Fri Jan 2");
  assert.equal(formatDay("2026-12-17", { year: false }), "Thu Dec 17");
});

test("formatMonth from a day or a month", () => {
  assert.equal(formatMonth("2026-12-17"), "Dec 2026");
  assert.equal(formatMonth("2026-12"), "Dec 2026");
  assert.equal(formatMonth("2027-01", { long: true }), "January 2027");
  assert.throws(() => formatMonth("2026-13"), RangeError);
});

test("dayLabel next to today", () => {
  const t = "2026-12-17"; // a Thursday
  assert.equal(dayLabel("2026-12-17", t), "Today");
  assert.equal(dayLabel("2026-12-18", t), "Tomorrow");
  assert.equal(dayLabel("2026-12-16", t), "Yesterday");
  assert.equal(dayLabel("2026-12-19", t), "Sat");
  assert.equal(dayLabel("2026-12-23", t), "Wed");
  assert.equal(dayLabel("2026-12-24", t), "Dec 24"); // a week on is a date, not "Thu" again
  assert.equal(dayLabel("2026-12-15", t), "Dec 15");
  assert.equal(dayLabel("2027-01-05", t), "Jan 5, 2027");
  assert.equal(dayLabel("2025-12-17", t), "Dec 17, 2025");
  // Across the new year, Tomorrow is still Tomorrow.
  assert.equal(dayLabel("2027-01-01", "2026-12-31"), "Tomorrow");
});
