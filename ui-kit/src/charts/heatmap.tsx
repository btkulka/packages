import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "../hooks.js";
import { addDaysIso, isoToDate } from "../logic.js";
import { ACCENT, tint } from "./util.js";

export interface HeatCell {
  /** yyyy-mm-dd. */
  date: string;
  /** 0..1 intensity; null: nothing due that day. */
  ratio: number | null;
  /** What the tooltip and a screen reader say ("3 of 4"). */
  label: string;
  /** Due but nothing logged: drawn as an empty cell (with ratio null). */
  miss?: boolean;
  /** Hatched. */
  skipped?: boolean;
  /** Paint this cell in its own colour (a day filled from elsewhere). */
  tint?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The first day of the week `iso` falls in, weeks starting on `weekStart` (0 Sunday … 6 Saturday). */
export function weekStartOf(iso: string, weekStart = 0): string {
  const back = (isoToDate(iso).getDay() - weekStart + 7) % 7;
  return addDaysIso(iso, -back);
}

/**
 * The calendar's grid: a column per week (seven slots each, null outside the cells), and where each month's
 * label goes (the first column holding that month's first week).
 */
export function heatmapLayout<C extends { date: string }>(cells: readonly C[], weekStart = 0): { columns: (C | null)[][]; months: { col: number; month: number }[] } {
  if (!cells.length) return { columns: [], months: [] };
  const byDate = new Map(cells.map((c) => [c.date, c]));
  const first = cells[0].date;
  const end = cells[cells.length - 1].date;
  const columns: (C | null)[][] = [];
  const months: { col: number; month: number }[] = [];
  let lastMonth = "";
  for (let ws = weekStartOf(first, weekStart), col = 0; ws <= end; ws = addDaysIso(ws, 7), col++) {
    const column: (C | null)[] = [];
    for (let i = 0; i < 7; i++) {
      const d = addDaysIso(ws, i);
      column.push(byDate.get(d) ?? null);
      const m = d.slice(0, 7);
      if (m !== lastMonth && d >= first && d <= end && Number(d.slice(8)) <= 7) {
        lastMonth = m;
        months.push({ col, month: Number(d.slice(5, 7)) - 1 });
      }
    }
    columns.push(column);
  }
  return { columns, months };
}

export interface HeatmapProps {
  /** Oldest first, one per day (gaps are drawn as nothing). */
  cells: readonly HeatCell[];
  /** Default the accent. */
  color?: string;
  /** 0 Sunday (default) … 6 Saturday. */
  weekStart?: number;
  onPick?: (date: string) => void;
  /** "Less … More" under it. Default true. */
  legend?: boolean;
  /** How a day is said in the tooltip. Default "Mon 2 Dec". */
  formatDay?: (date: string) => ReactNode;
  monthNames?: readonly string[];
  dayNames?: readonly string[];
  /** Cell size in px. Default 11. */
  cell?: number;
  label?: string;
  className?: string;
}

const defaultDay = (iso: string) => {
  const d = isoToDate(iso);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

/**
 * A GitHub-style calendar: a column per week, a row per weekday, one hue stepped by intensity. Scrolls to the
 * latest day on a narrow screen; one Tab stop (the latest day), the arrows walk days and weeks, Home and End go
 * to the ends.
 */
export function Heatmap({ cells, color = ACCENT, weekStart = 0, onPick, legend = true, formatDay = defaultDay, monthNames = MONTHS, dayNames = DAYS, cell = 11, label = "Calendar", className }: HeatmapProps) {
  const [tip, setTip] = useState<{ x: number; y: number; cell: HeatCell } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const { columns, months } = useMemo(() => heatmapLayout(cells, weekStart), [cells, weekStart]);
  useEffect(() => {
    const el = wrap.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [columns.length]);
  const fill = (ratio: number) => tint(color, 0.22 + 0.78 * Math.min(1, Math.max(0, ratio)));
  const latest = cells[cells.length - 1]?.date;
  const place = (el: HTMLElement, c: HeatCell) => {
    const r = el.getBoundingClientRect();
    const h = host.current!.getBoundingClientRect();
    setTip({ x: r.left - h.left + r.width / 2, y: r.top - h.top, cell: c });
  };
  const grid = { gridTemplateColumns: `repeat(${columns.length}, ${cell}px)`, "--ui-heat-cell": `${cell}px` } as CSSProperties;
  return (
    <div className={cx("ui-chart", "ui-heat", className)} ref={host} onMouseLeave={() => setTip(null)}>
      <div className="ui-heat__wrap" ref={wrap} onScroll={() => setTip(null)}>
        <div className="ui-heat__frame">
          <div className="ui-heat__days" style={{ gridTemplateRows: `repeat(7, ${cell}px)` }} aria-hidden="true">
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i} style={{ visibility: i % 2 === 1 ? "visible" : "hidden" }}>
                {dayNames[(weekStart + i) % 7]}
              </span>
            ))}
          </div>
          <div>
            <div className="ui-heat__months" style={grid} aria-hidden="true">
              {months.map((m) => (
                <span key={m.col} style={{ gridColumn: m.col + 1 }}>
                  {monthNames[m.month]}
                </span>
              ))}
            </div>
            <div
              className="ui-heat__grid"
              style={{ ...grid, gridTemplateRows: `repeat(7, ${cell}px)` }}
              role="grid"
              aria-label={label}
              onKeyDown={(e) => {
                const from = (e.target as HTMLElement).dataset?.date;
                if (!from || !cells.length) return;
                const days = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" ? -7 : e.key === "ArrowRight" ? 7 : null;
                const to = e.key === "Home" ? cells[0].date : e.key === "End" ? latest : days == null ? null : addDaysIso(from, days);
                if (!to) return;
                e.preventDefault();
                const clamped = to < cells[0].date ? cells[0].date : to > latest ? latest : to;
                e.currentTarget.querySelector<HTMLElement>(`[data-date="${clamped}"]`)?.focus();
              }}
            >
              {columns.map((col, ci) =>
                col.map((c, ri) => {
                  if (!c) return <span key={`${ci}-${ri}`} className="ui-heat__cell is-off" style={{ gridColumn: ci + 1, gridRow: ri + 1 }} />;
                  const style: CSSProperties = { gridColumn: ci + 1, gridRow: ri + 1 };
                  if (c.tint) style.background = c.tint;
                  else if (c.ratio != null && c.ratio > 0) style.background = fill(c.ratio);
                  return (
                    <span
                      key={c.date}
                      className={cx("ui-heat__cell", c.ratio == null && !c.miss && "is-unscheduled", c.skipped && "is-skipped", c.date === latest && "is-latest", onPick && "is-pickable")}
                      style={style}
                      tabIndex={c.date === latest ? 0 : -1}
                      data-date={c.date}
                      role={onPick ? "button" : "gridcell"}
                      aria-label={`${typeof formatDay(c.date) === "string" ? formatDay(c.date) : c.date}: ${c.label}`}
                      onMouseEnter={(e) => place(e.currentTarget, c)}
                      onFocus={(e) => place(e.currentTarget, c)}
                      onBlur={() => setTip(null)}
                      onClick={(e) => {
                        place(e.currentTarget, c);
                        onPick?.(c.date);
                      }}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onPick && (e.preventDefault(), onPick(c.date))}
                    />
                  );
                }),
              )}
            </div>
          </div>
        </div>
      </div>
      {legend && (
        <div className="ui-heat__legend" aria-hidden="true">
          <span>Less</span>
          {[0, 0.25, 0.5, 0.75, 1].map((r) => (
            <i key={r} style={{ width: cell, height: cell, background: r === 0 ? "var(--ui-surface-3)" : fill(r) }} />
          ))}
          <span>More</span>
        </div>
      )}
      {tip && (
        <div className="ui-chart-tip" role="status" style={{ left: tip.x, top: tip.y }}>
          <strong>{tip.cell.label}</strong>
          <span>{formatDay(tip.cell.date)}</span>
        </div>
      )}
    </div>
  );
}

export interface HeatStripProps {
  /** One per cell, oldest first. */
  values: readonly number[];
  /** The value that's full colour. Default the largest. */
  target?: number;
  /** Each cell's name in its title ("Week of 2 Dec"). */
  labels?: readonly string[];
  /** How a value is said in a title. Default the number. */
  formatValue?: (v: number) => string;
  color?: string;
  size?: "sm" | "lg";
  /** Spoken name. */
  label: string;
  className?: string;
}

/** A row of cells, one hue stepped by value: the last few weeks or periods at a glance. */
export function HeatStrip({ values, target, labels, formatValue = String, color = ACCENT, size = "sm", label, className }: HeatStripProps) {
  const max = Math.max(1e-9, target ?? Math.max(0, ...values));
  return (
    <span className={cx("ui-hstrip", `ui-hstrip--${size}`, className)} role="img" aria-label={label}>
      {values.map((v, k) => (
        <span key={k} className={cx("ui-hstrip__cell", !v && "is-empty")} style={v ? { background: tint(color, Math.min(1, 0.25 + (0.75 * v) / max)) } : undefined} title={labels ? `${labels[k]}: ${formatValue(v)}` : formatValue(v)} />
      ))}
    </span>
  );
}
