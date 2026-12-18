# @btkulka/day-kit

Calendar days as `YYYY-MM-DD` strings, with "today" read in an explicit time zone, so an evening in Austin is never filed under tomorrow. Browser-safe (Intl only, no `node:*`), no runtime dependencies, ESM and CommonJS.

```json
"dependencies": { "@btkulka/day-kit": "file:../packages/day-kit" }
```

```ts
import { today, dayOf, addDays, weekStart, dayLabel } from "@btkulka/day-kit";

const tz = "America/Chicago";
const t = today(tz);                       // "2026-12-17", even at 21:30 when UTC is on the 18th
dayOf("2026-12-18T03:30:00Z", tz);         // "2026-12-17"
weekStart(t, 1);                           // "2026-12-14", the Monday
dayLabel(addDays(t, 2), t);                // "Sat"
```

## Two kinds of function

**Day math** never looks at a clock or a zone. It runs on UTC midnights, so a daylight-saving change can't move a day. Every function throws a `RangeError` on anything that isn't a real `YYYY-MM-DD`.

| | |
|---|---|
| `isDay(v)` | A real calendar day (`2026-02-30` is not) |
| `parseDay(text)` | The day at the start of `2026-12-17` or `2026-12-17T21:00…`, as written; `undefined` otherwise |
| `makeDay(y, m, d)` | `"2026-03-08"`, or `undefined` for a day that doesn't exist |
| `addDays(day, n)`, `addMonths(day, n)` | `addMonths` holds the day to the month's length: Jan 31 + 1 is Feb 28 |
| `daysBetween(from, to)` | `to − from`: tomorrow is 1 |
| `weekday(day)` | 0 Sunday … 6 Saturday |
| `weekStart(day, start = 0)`, `weekEnd(day, start = 0)` | Weeks start on any weekday (`WeekStart`, 0–6) |
| `weekdayOrder(start = 0)` | `[1,2,3,4,5,6,0]` for a Monday week, for headers |
| `monthStart`, `monthEnd`, `daysInMonth` | |
| `dayRange(from, to)` | Inclusive; empty when backwards |
| `dayMs(day)` | UTC midnight in ms, for sorting and grids |

**Zones** take an IANA name. Where one is optional it defaults to this runtime's (`localZone()`); pass the app's zone to be sure.

| | |
|---|---|
| `today(tz?, now?)` | Today in tz; `now` for tests |
| `dayOf(at, tz?)` | The day a `Date`, ms or ISO timestamp falls on in tz. A bare day, or a wall time with no offset (`2026-12-17T21:00`), is its own day and passes through |
| `zonedToUtc(wall, tz)` | `2026-12-17` (midnight) or `2026-12-17T21:00[:ss]` in tz → its instant. A time skipped by spring-forward reads an hour on (2:30 → 3:30); a time that happens twice at fall-back is the first one |
| `utcToZoned(at, tz, { seconds? })` | An instant → `"2026-12-17T21:00"` in tz |
| `dayBounds(day, tz)` | `{ start, end }` instants, end exclusive: 23 or 25 hours across DST |
| `zoneOffset(at, tz)` | Minutes from UTC (Chicago in winter: −360) |
| `isZone(tz)`, `localZone()` | |

**Words**, in English, from the day string alone:

| | |
|---|---|
| `formatDay(day, { weekday = true, long, year })` | `Thu Dec 17`, `Dec 17`, `Thu Dec 17, 2026`, `Thursday, December 17, 2026`. `year: today` (or a year number) shows it only when it differs |
| `formatMonth(dayOrMonth, { long })` | `Dec 2026`, `December 2026` |
| `weekdayName(day, "short" \| "long")` | `Thu`, `Thursday` |
| `dayLabel(day, today)` | `Today`, `Tomorrow`, `Yesterday`, the weekday for the rest of the coming week (`Tue`), else `Dec 17` (with the year when it isn't today's) |
| `WEEKDAYS_SHORT`, `WEEKDAYS_LONG`, `MONTHS_SHORT`, `MONTHS_LONG` | |

App-specific wording (expiry labels, `D+3`, "in 3 d") and loose date parsing from free text stay in the apps.

## Working on it

`npm run build -w day-kit`, `npm run typecheck -w day-kit`, `npm test -w day-kit` from `D:/source/packages`. The tests cover DST gaps and folds (Chicago, London, Lord Howe's half hour), a zone that skips midnight (Santiago), a day a zone skipped (Samoa, 30 Dec 2011), UTC+14 and −11, and a round trip of every hour of 2026 in five zones.
