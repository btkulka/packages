import { useRef, useState, type ReactNode } from "react";
import { cx } from "../hooks.js";
import { ACCENT, labelled, niceTop, tint, tipAlign } from "./util.js";

export interface BarSegment {
  value: number;
  /** Default the chart's colour, stepped lighter for each segment above the first. */
  color?: string;
  /** Its name in the tooltip and the table ("eaten", "thrown out"). */
  label?: string;
}

export interface Bar {
  label: string;
  /** null: no value (a dash on the baseline). With segments, left out: their sum. */
  value?: number | null;
  /** Stacked from the baseline up, first at the bottom. */
  segments?: readonly BarSegment[];
  /** A second line in the tooltip ("3 trips"). */
  detail?: ReactNode;
  /** Drawn fainter (a month still running). */
  soft?: boolean;
  /** The tooltip's own name for it ("Week of 2 Dec"); default the label. */
  name?: string;
}

export interface BarChartProps {
  bars: readonly Bar[];
  /** Default the accent. */
  color?: string;
  /** The top of the scale. Default: the tallest bar, or a round number above it with `niceScale`. */
  max?: number;
  /** Round the top up to 1, 2, 2.5 or 5 × 10ⁿ (money, counts). */
  niceScale?: boolean;
  /** Drawing height in px (it scales with the width). Default 150. */
  height?: number;
  /** Default: the number as it is. */
  formatValue?: (v: number) => string;
  /** Gridlines with their values at the left. `true`: 0, half and the top. */
  yTicks?: readonly number[] | boolean;
  /** Show every nth label. Default: about seven of them. */
  labelEvery?: number;
  /** Count the labels from the first bar or back from the last (so the latest always has one). Default "end". */
  labelFrom?: "start" | "end";
  /** Label the tallest bar (and the last, with `labelLast`) above it. Default true. */
  labelPeak?: boolean;
  labelLast?: boolean;
  /** A "As a table" toggle under the chart, with a column per segment. */
  table?: boolean | { label: string; valueLabel?: string };
  /** Tooltip contents. Default: the value (or each segment) over the name and detail. */
  tooltip?: (bar: Bar, total: number) => ReactNode;
  /** Spoken name ("Spending by week"). */
  label: string;
  /** Said when there are no bars or all are zero. Default "Nothing to show yet." */
  empty?: ReactNode;
  onPick?: (bar: Bar, index: number) => void;
  className?: string;
}

const W = 720;
const totalOf = (b: Bar): number | null => (b.segments ? (b.value ?? b.segments.reduce((s, x) => s + x.value, 0)) : (b.value ?? null));

/**
 * Columns from one baseline, one hue with rounded caps, optionally stacked; the peak labelled, a tooltip on
 * hover, focus or tap (each column is a button), optional gridlines and a table twin.
 */
export function BarChart({ bars, color = ACCENT, max, niceScale, height = 150, formatValue = (v) => String(Math.round(v * 100) / 100), yTicks, labelEvery, labelFrom = "end", labelPeak = true, labelLast, table, tooltip, label, empty = "Nothing to show yet.", onPick, className }: BarChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);
  const n = bars.length;
  const totals = bars.map(totalOf);
  const tallest = Math.max(0, ...totals.map((t) => t ?? 0));
  if (!n || (!tallest && max === undefined)) return <p className="ui-chart-empty">{empty}</p>;
  const top = max ?? (niceScale ? niceTop(tallest) : tallest || 1);
  const ticks = yTicks === true ? [0, top / 2, top] : yTicks || [];
  const H = height;
  const pad = { l: ticks.length ? 40 : 6, r: 6, t: 18, b: 22 };
  const slot = (W - pad.l - pad.r) / n;
  const bw = Math.min(24, slot * 0.62);
  const base = H - pad.b;
  const yOf = (v: number) => base - (base - pad.t) * Math.min(1, Math.max(0, v / top));
  const peak = totals.reduce<number>((bi, t, i) => ((t ?? -1) > (totals[bi] ?? -1) ? i : bi), 0);
  const every = labelEvery ?? Math.max(1, Math.ceil(n / (bars.some((b) => b.label.length > 6) ? 5 : 7)));
  const segColor = (s: BarSegment, k: number) => s.color ?? (k === 0 ? color : tint(color, Math.max(0.3, 1 - k * 0.35)));
  const cap = (x0: number, x1: number, y0: number, y1: number, round: boolean) => {
    const h = y0 - y1;
    if (h <= 0) return "";
    const r = round ? Math.min(4, h, (x1 - x0) / 2) : 0;
    return `M${x0},${y0} V${y1 + r} Q${x0},${y1} ${x0 + r},${y1} H${x1 - r} Q${x1},${y1} ${x1},${y1 + r} V${y0} Z`;
  };
  const h = hover === null ? null : bars[hover];
  const tipBody = (b: Bar, t: number) =>
    tooltip ? (
      tooltip(b, t)
    ) : (
      <>
        <strong>{b.segments ? b.segments.map((s) => `${formatValue(s.value)}${s.label ? ` ${s.label}` : ""}`).join(" · ") : totalOf(b) == null ? "—" : formatValue(t)}</strong>
        <span>
          {b.name ?? b.label}
          {b.detail ? <> · {b.detail}</> : null}
        </span>
      </>
    );
  const tableSpec = typeof table === "object" ? table : { label: "", valueLabel: "Value" };
  const segLabels = bars.find((b) => b.segments)?.segments?.map((s, k) => s.label ?? `Part ${k + 1}`);

  return (
    <div className={cx("ui-chart", "ui-bars", className)}>
      <div className="ui-chart__plot" ref={ref} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={yOf(t)} y2={yOf(t)} stroke="var(--ui-line)" strokeWidth={1} shapeRendering="crispEdges" />
              <text x={pad.l - 8} y={yOf(t) + 4} textAnchor="end" className="ui-chart__axis">
                {formatValue(t)}
              </text>
            </g>
          ))}
          <line x1={pad.l} x2={W - pad.r} y1={base} y2={base} stroke="var(--ui-line-2)" strokeWidth={1} shapeRendering="crispEdges" />
          {bars.map((b, i) => {
            const cx0 = pad.l + slot * i + slot / 2;
            const x0 = cx0 - bw / 2;
            const x1 = cx0 + bw / 2;
            const t = totals[i];
            const on = hover === i;
            let marks: ReactNode;
            if (t == null) marks = <line x1={x0} x2={x1} y1={base - 1} y2={base - 1} stroke="var(--ui-line-2)" strokeWidth={2} />;
            else if (b.segments) {
              let acc = 0;
              const segs = b.segments.filter((s) => s.value > 0);
              marks = segs.map((s, k) => {
                const y0 = yOf(acc);
                acc += s.value;
                const fill = segColor(s, b.segments!.indexOf(s));
                return <path key={k} d={cap(x0, x1, y0, yOf(acc), k === segs.length - 1)} fill={b.soft ? tint(fill, 0.45) : fill} opacity={on ? 0.85 : 1} />;
              });
            } else marks = <path d={cap(x0, x1, base, yOf(t), true)} fill={b.soft ? tint(color, 0.45) : on ? tint(color, 0.85) : color} />;
            const tag = t != null && t > 0 && hover === null && ((labelPeak && i === peak) || (labelLast && i === n - 1));
            return (
              <g key={i}>
                {marks}
                {tag && (
                  <text x={cx0} y={yOf(t) - 5} textAnchor="middle" className="ui-chart__value">
                    {formatValue(t)}
                  </text>
                )}
                {labelled(i, n, every, labelFrom) && (
                  <text x={cx0} y={H - 6} textAnchor="middle" className="ui-chart__axis">
                    {b.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <div className="ui-bars__hits" role="list" aria-label={label} style={{ left: `${(pad.l / W) * 100}%`, right: `${(pad.r / W) * 100}%` }}>
          {bars.map((b, i) => (
            <button
              key={i}
              type="button"
              role="listitem"
              className="ui-bars__hit"
              aria-label={`${b.name ?? b.label}: ${totals[i] == null ? "no value" : b.segments ? b.segments.map((s) => `${formatValue(s.value)}${s.label ? ` ${s.label}` : ""}`).join(", ") : formatValue(totals[i]!)}`}
              onPointerEnter={(e) => e.pointerType === "mouse" && setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              onClick={() => {
                setHover(hover === i ? null : i);
                onPick?.(b, i);
              }}
            />
          ))}
        </div>
        {h && hover !== null && (
          <div className={cx("ui-chart-tip", tipAlign(hover, n) && `is-${tipAlign(hover, n)}`)} role="status" style={{ left: `${((pad.l + slot * hover + slot / 2) / W) * 100}%`, top: `${(yOf(totals[hover] ?? 0) / H) * 100}%` }}>
            {tipBody(h, totals[hover] ?? 0)}
          </div>
        )}
      </div>
      {table && (
        <>
          <button type="button" className="ui-chart__table-toggle" aria-expanded={showTable} onClick={() => setShowTable(!showTable)}>
            {showTable ? "Hide the table" : "As a table"}
          </button>
          {showTable && (
            <table className="ui-chart__table">
              <thead>
                <tr>
                  <th scope="col">{tableSpec.label}</th>
                  {segLabels ? segLabels.map((s) => <th key={s} scope="col">{s}</th>) : <th scope="col">{tableSpec.valueLabel ?? "Value"}</th>}
                </tr>
              </thead>
              <tbody>
                {[...bars].reverse().map((b, i) => (
                  <tr key={i}>
                    <td>{b.name ?? b.label}</td>
                    {b.segments ? b.segments.map((s, k) => <td key={k}>{formatValue(s.value)}</td>) : <td>{totalOf(b) == null ? "—" : formatValue(totalOf(b)!)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
