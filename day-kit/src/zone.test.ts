import assert from "node:assert/strict";
import { test } from "node:test";
import { dayBounds, dayOf, isZone, localZone, today, utcToZoned, zonedToUtc, zoneOffset } from "./zone.js";

const CHI = "America/Chicago";
const iso = (d: Date) => d.toISOString();
const hours = (b: { start: Date; end: Date }) => (b.end.getTime() - b.start.getTime()) / 3_600_000;

test("today is the zone's day, not UTC's: a Chicago evening is still today", () => {
  // 21:30 in Chicago on Dec 17 is 03:30 UTC on Dec 18.
  const now = new Date("2026-12-18T03:30:00Z");
  assert.equal(today(CHI, now), "2026-12-17");
  assert.equal(today("UTC", now), "2026-12-18");
  assert.equal(today("Asia/Tokyo", now), "2026-12-18");
  assert.equal(today("Pacific/Kiritimati", new Date("2026-12-17T10:00:00Z")), "2026-12-18"); // UTC+14
  assert.equal(today("Pacific/Pago_Pago", new Date("2026-12-17T10:00:00Z")), "2026-12-16"); // UTC-11
  assert.equal(today("Asia/Kolkata", new Date("2026-12-17T18:29:59Z")), "2026-12-17"); // +5:30
  assert.equal(today("Asia/Kolkata", new Date("2026-12-17T18:30:00Z")), "2026-12-18");
});

test("today defaults to this runtime's zone and the real clock", () => {
  assert.equal(today(), dayOf(new Date(), localZone()));
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/);
});

test("dayOf reads instants as Dates, ms or ISO timestamps", () => {
  assert.equal(dayOf(new Date("2026-12-18T05:59:59Z"), CHI), "2026-12-17");
  assert.equal(dayOf(new Date("2026-12-18T06:00:00Z"), CHI), "2026-12-18");
  assert.equal(dayOf(Date.parse("2026-12-18T05:59:59Z"), CHI), "2026-12-17");
  assert.equal(dayOf("2026-12-18T03:00:00.000Z", CHI), "2026-12-17");
  assert.equal(dayOf("2026-12-17T23:00:00-06:00", "UTC"), "2026-12-18");
  // Midnight exactly is the new day; the millisecond before it is the old one.
  assert.equal(dayOf("2026-07-01T05:00:00Z", CHI), "2026-07-01");
  assert.equal(dayOf("2026-07-01T04:59:59.999Z", CHI), "2026-06-30");
});

test("dayOf lets a day or an offset-less wall time through as written", () => {
  assert.equal(dayOf("2026-12-17", "Asia/Tokyo"), "2026-12-17");
  assert.equal(dayOf("2026-12-17T23:30", "Asia/Tokyo"), "2026-12-17");
  assert.equal(dayOf("2026-12-17 23:30:15", "Pacific/Kiritimati"), "2026-12-17");
  assert.throws(() => dayOf("not a date", CHI), RangeError);
  assert.throws(() => dayOf(Number.NaN, CHI), RangeError);
});

test("an unknown zone is refused", () => {
  assert.equal(isZone(CHI), true);
  assert.equal(isZone("UTC"), true);
  assert.equal(isZone("Mars/Olympus"), false);
  assert.equal(isZone(""), false);
  assert.equal(isZone(undefined), false);
  assert.throws(() => today("Mars/Olympus"));
});

test("zonedToUtc on an ordinary day, summer and winter", () => {
  assert.equal(iso(zonedToUtc("2026-12-17T21:00", CHI)), "2026-12-18T03:00:00.000Z");
  assert.equal(iso(zonedToUtc("2026-07-04T21:00", CHI)), "2026-07-05T02:00:00.000Z");
  assert.equal(iso(zonedToUtc("2026-12-17", CHI)), "2026-12-17T06:00:00.000Z");
  assert.equal(iso(zonedToUtc("2026-12-17 08:30:15", "Asia/Kolkata")), "2026-12-17T03:00:15.000Z");
  assert.equal(iso(zonedToUtc("2026-12-17T00:00", "UTC")), "2026-12-17T00:00:00.000Z");
  assert.equal(iso(zonedToUtc("2026-12-17T00:00", "Pacific/Kiritimati")), "2026-12-16T10:00:00.000Z");
});

test("zonedToUtc in a spring-forward gap reads the time an hour on", () => {
  // Chicago, Sun 8 Mar 2026: 2:00 CST jumps to 3:00 CDT; 2:30 never happens.
  assert.equal(iso(zonedToUtc("2026-03-08T02:30", CHI)), "2026-03-08T08:30:00.000Z");
  assert.equal(utcToZoned(zonedToUtc("2026-03-08T02:30", CHI), CHI), "2026-03-08T03:30");
  assert.equal(iso(zonedToUtc("2026-03-08T01:59", CHI)), "2026-03-08T07:59:00.000Z");
  assert.equal(iso(zonedToUtc("2026-03-08T03:00", CHI)), "2026-03-08T08:00:00.000Z");
  // London, Sun 29 Mar 2026: 1:00 GMT jumps to 2:00 BST.
  assert.equal(utcToZoned(zonedToUtc("2026-03-29T01:15", "Europe/London"), "Europe/London"), "2026-03-29T02:15");
});

test("zonedToUtc in a fall-back fold takes the first of the two", () => {
  // Chicago, Sun 1 Nov 2026: 1:30 happens at 06:30Z (CDT) and again at 07:30Z (CST).
  assert.equal(iso(zonedToUtc("2026-11-01T01:30", CHI)), "2026-11-01T06:30:00.000Z");
  assert.equal(iso(zonedToUtc("2026-11-01T00:59", CHI)), "2026-11-01T05:59:00.000Z");
  assert.equal(iso(zonedToUtc("2026-11-01T02:00", CHI)), "2026-11-01T08:00:00.000Z");
  // Lord Howe Island moves half an hour: 2:00 (+11) back to 1:30 (+10:30) on 5 Apr 2026.
  assert.equal(iso(zonedToUtc("2026-04-05T01:45", "Australia/Lord_Howe")), "2026-04-04T14:45:00.000Z");
});

test("zonedToUtc and utcToZoned round-trip every hour through a whole DST year", () => {
  for (const tz of [CHI, "Europe/London", "Australia/Sydney", "Asia/Kolkata", "America/Santiago"]) {
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2027, 0, 1); t += 3_600_000) {
      const wall = utcToZoned(t, tz);
      const back = zonedToUtc(wall, tz).getTime();
      // Exact, except the second pass through a fold, which reads as the first.
      if (back !== t) assert.equal(t - back, (zoneOffset(back, tz) - zoneOffset(t, tz)) * 60_000, `${tz} ${wall}`);
    }
  }
});

test("zonedToUtc refuses what isn't a wall time", () => {
  for (const w of ["2026-02-30", "2026-12-17T24:00", "2026-12-17T12:60", "12/17/2026", "2026-12-17T9:00"]) {
    assert.throws(() => zonedToUtc(w, CHI), RangeError, w);
  }
});

test("utcToZoned shows the wall clock, with seconds when asked", () => {
  assert.equal(utcToZoned(new Date("2026-12-18T03:00:00Z"), CHI), "2026-12-17T21:00");
  assert.equal(utcToZoned("2026-12-18T03:00:42Z", CHI, { seconds: true }), "2026-12-17T21:00:42");
  // Midnight is 00, never 24.
  assert.equal(utcToZoned("2026-12-17T06:00:00Z", CHI), "2026-12-17T00:00");
});

test("zoneOffset in minutes, summer and winter and in odd zones", () => {
  assert.equal(zoneOffset(new Date("2026-12-17T12:00:00Z"), CHI), -360);
  assert.equal(zoneOffset(new Date("2026-07-17T12:00:00Z"), CHI), -300);
  assert.equal(zoneOffset(Date.UTC(2026, 11, 17), "Asia/Kolkata"), 330);
  assert.equal(zoneOffset(Date.UTC(2026, 11, 17), "Asia/Kathmandu"), 345);
  assert.equal(zoneOffset(Date.UTC(2026, 11, 17), "UTC"), 0);
});

test("dayBounds: 24 hours most days, 23 and 25 across DST", () => {
  const plain = dayBounds("2026-12-17", CHI);
  assert.equal(iso(plain.start), "2026-12-17T06:00:00.000Z");
  assert.equal(iso(plain.end), "2026-12-18T06:00:00.000Z");
  assert.equal(hours(dayBounds("2026-03-08", CHI)), 23);
  assert.equal(hours(dayBounds("2026-11-01", CHI)), 25);
  assert.equal(hours(dayBounds("2026-03-29", "Europe/London")), 23);
  assert.equal(hours(dayBounds("2026-04-05", "Australia/Lord_Howe")), 24.5);
  // Every instant inside the bounds is that day, the end is the next.
  const b = dayBounds("2026-11-01", CHI);
  assert.equal(dayOf(b.start, CHI), "2026-11-01");
  assert.equal(dayOf(b.end.getTime() - 1, CHI), "2026-11-01");
  assert.equal(dayOf(b.end, CHI), "2026-11-02");
});

test("a zone that skips midnight starts its day at 1:00", () => {
  // Chile springs forward at midnight: Sun 6 Sep 2026 begins at 01:00 (-03).
  const b = dayBounds("2026-09-06", "America/Santiago");
  assert.equal(utcToZoned(b.start, "America/Santiago"), "2026-09-06T01:00");
  assert.equal(dayOf(b.start, "America/Santiago"), "2026-09-06");
  assert.equal(dayOf(b.start.getTime() - 1, "America/Santiago"), "2026-09-05");
  assert.equal(hours(b), 23);
});

test("a day a zone skipped entirely: Samoa went from 29 to 31 Dec 2011", () => {
  assert.equal(dayOf("2011-12-30T09:59:59Z", "Pacific/Apia"), "2011-12-29");
  assert.equal(dayOf("2011-12-30T10:00:00Z", "Pacific/Apia"), "2011-12-31");
  // Its "midnight" lands where the 31st began.
  assert.equal(utcToZoned(zonedToUtc("2011-12-30", "Pacific/Apia"), "Pacific/Apia"), "2011-12-31T00:00");
  assert.equal(hours(dayBounds("2011-12-30", "Pacific/Apia")), 0);
});
