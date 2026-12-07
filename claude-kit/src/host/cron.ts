// The next time a five-field cron expression fires, in local time, the way
// Claude Code's session crons (CronCreate, ScheduleWakeup, /loop) read them:
// minute hour day-of-month month day-of-week, each a *, a number, a range, a
// list or a step (*/15, 1-5, 0,30, 9-17/2); day-of-week 0-7 with 0 and 7 both
// Sunday; when both days are restricted, either one matching is enough. A
// one-shot wakeup's expression names a single minute, which this finds too.

type Field = Set<number>;

const BOUNDS: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

function field(text: string, [lo, hi]: [number, number]): Field | undefined {
  const out: Field = new Set();
  for (const part of text.split(",")) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part.trim());
    if (!m) return undefined;
    const step = m[4] ? Number(m[4]) : 1;
    const from = m[1] === "*" ? lo : Number(m[2]);
    const to = m[1] === "*" ? hi : m[3] !== undefined ? Number(m[3]) : m[4] ? hi : from;
    if (step < 1 || from < lo || to > hi || from > to) return undefined;
    for (let n = from; n <= to; n += step) out.add(n);
  }
  return out;
}

/** The next minute (ms since 1970) after `from` that `expr` fires at, or undefined when it doesn't read or won't fire within a year and a bit. */
export function nextCron(expr: string, from = Date.now()): number | undefined {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return undefined;
  const fields = parts.map((p, i) => field(p, BOUNDS[i]));
  if (fields.some((f) => !f)) return undefined;
  const [min, hour, dom, month, dowRaw] = fields as Field[];
  const dow = new Set([...dowRaw].map((d) => d % 7));
  const domAny = parts[2] === "*";
  const dowAny = parts[4] === "*";
  const dayOk = (d: Date) => {
    const a = dom.has(d.getDate());
    const b = dow.has(d.getDay());
    return domAny && dowAny ? true : domAny ? b : dowAny ? a : a || b;
  };
  const t = new Date(from);
  t.setSeconds(0, 0);
  t.setMinutes(t.getMinutes() + 1);
  const end = from + 400 * 86400000;
  while (t.getTime() <= end) {
    if (!month.has(t.getMonth() + 1)) {
      t.setMonth(t.getMonth() + 1, 1);
      t.setHours(0, 0, 0, 0);
    } else if (!dayOk(t)) {
      t.setDate(t.getDate() + 1);
      t.setHours(0, 0, 0, 0);
    } else if (!hour.has(t.getHours())) {
      t.setHours(t.getHours() + 1, 0, 0, 0);
    } else if (!min.has(t.getMinutes())) {
      t.setMinutes(t.getMinutes() + 1, 0, 0);
    } else return t.getTime();
  }
  return undefined;
}
