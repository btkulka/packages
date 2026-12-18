// A plan's billing periods: each starts on the plan's day of the month and runs to the day before the next.

const pad = (n: number) => String(n).padStart(2, "0");
/** A local date as YYYY-MM-DD. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDay = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m, d };
};
/** The same day of the month `n` months on, held to the month's last day (Jan 31 → Feb 28). */
export function addMonths(day: string, n: number): string {
  const { y, m, d } = parseDay(day);
  const first = new Date(y, m - 1 + n, 1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return dayOf(new Date(first.getFullYear(), first.getMonth(), Math.min(d, last)));
}

export interface Period {
  /** Its first day, YYYY-MM-DD; "pre" for usage before the plan started. */
  key: string;
  start: string;
  /** The day after its last. */
  end: string;
  label: string;
  /** Today is in it. */
  current: boolean;
  /** Part of the plan (not before it started). */
  billed: boolean;
}

const short = (day: string, year = false) => new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year && { year: "numeric" }) });

/** The plan's periods from its first day through the one holding today, oldest first, and one before for earlier usage. */
export function periodsOf(start: string, today: string, firstUse?: string): Period[] {
  const out: Period[] = [];
  if (firstUse && firstUse < start) out.push({ key: "pre", start: firstUse, end: start, label: `Before ${short(start)}`, current: false, billed: false });
  for (let i = 0; i < 240; i++) {
    const s = addMonths(start, i);
    if (s > today) break;
    const e = addMonths(start, i + 1);
    const last = dayOf(new Date(new Date(`${e}T12:00:00`).getTime() - 86_400_000));
    out.push({ key: s, start: s, end: e, label: `${short(s)} – ${short(last)}`, current: today >= s && today < e, billed: true });
  }
  return out;
}
export const periodFor = (day: string, periods: Period[]) => periods.find((p) => day >= p.start && day < p.end)?.key;
