import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { cx } from "../hooks.js";
import { ACCENT, spread, tint } from "./util.js";

export interface LinePoint {
  /** The x label ("2026-12-01", "Week 48"); formatX turns it into words. */
  x: string;
  y: number;
}

export interface LineChartProps {
  points: readonly LinePoint[];
  /** Default the accent. */
  color?: string;
  /** The scale. Default 0 to 1 (a rate); below zero for a balance (the wash runs to the zero line). */
  yMin?: number;
  yMax?: number;
  /** Fit yMin/yMax to the points (with a little room) instead. */
  fit?: boolean;
  height?: number;
  formatY?: (y: number) => string;
  formatX?: (x: string) => string;
  /** Gridlines. Default: yMin, the middle and yMax. */
  yTicks?: readonly number[];
  /** How many x labels. Default 6. */
  xTicks?: number;
  /** The latest value beside its point. Default true. */
  endLabel?: boolean;
  /** A wash under the line. Default true. */
  area?: boolean;
  /** Spoken name. */
  label: string;
  empty?: ReactNode;
  className?: string;
}

const W = 720;

/** One 2px line with a wash down to zero, a hairline grid, and a crosshair tooltip that snaps to the nearest point. */
export function LineChart({ points, color = ACCENT, yMin: yMinIn = 0, yMax: yMaxIn = 1, fit, height = 160, formatY = (y) => `${Math.round(y * 100)}%`, formatX = (x) => x, yTicks, xTicks = 6, endLabel = true, area = true, label, empty = "Not enough history yet.", className }: LineChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const n = points.length;
  if (!n) return <p className="ui-chart-empty">{empty}</p>;
  let yMin = yMinIn;
  let yMax = yMaxIn;
  if (fit) {
    const ys = points.map((p) => p.y);
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const room = (hi - lo || Math.abs(hi) || 1) * 0.1;
    yMin = lo - room;
    yMax = hi + room;
  }
  const span = yMax - yMin || 1;
  const H = height;
  const pad = { l: 44, r: endLabel ? 52 : 12, t: 10, b: 24 };
  const yOf = (y: number) => pad.t + (H - pad.t - pad.b) * (1 - (Math.max(yMin, Math.min(yMax, y)) - yMin) / span);
  const xs = points.map((_, i) => pad.l + (n <= 1 ? (W - pad.l - pad.r) / 2 : ((W - pad.l - pad.r) * i) / (n - 1)));
  const ys = points.map((p) => yOf(p.y));
  const path = points.map((_, i) => `${i ? "L" : "M"}${xs[i].toFixed(1)},${ys[i].toFixed(1)}`).join(" ");
  const zero = yOf(Math.max(yMin, Math.min(yMax, 0)));
  const wash = `${path} L${xs[n - 1].toFixed(1)},${zero} L${xs[0].toFixed(1)},${zero} Z`;
  const ticks = yTicks ?? [yMin, (yMin + yMax) / 2, yMax];
  const onMove = (e: PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    for (let i = 1; i < n; i++) if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
    setHover(best);
  };
  return (
    <div className={cx("ui-chart", className)}>
      <div className="ui-chart__plot" ref={ref} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={yOf(t)} y2={yOf(t)} stroke="var(--ui-line)" strokeWidth={1} shapeRendering="crispEdges" />
              <text x={pad.l - 8} y={yOf(t) + 4} textAnchor="end" className="ui-chart__axis">
                {formatY(t)}
              </text>
            </g>
          ))}
          {spread(n, xTicks).map((i) => (
            <text key={i} x={xs[i]} y={H - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} className="ui-chart__axis">
              {formatX(points[i].x)}
            </text>
          ))}
          {area && <path d={wash} fill={tint(color, 0.1)} />}
          <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {endLabel && (
            <g>
              <circle cx={xs[n - 1]} cy={ys[n - 1]} r={4} fill={color} stroke="var(--ui-surface-2)" strokeWidth={2} />
              <text x={xs[n - 1] + 8} y={ys[n - 1] + 4} className="ui-chart__value">
                {formatY(points[n - 1].y)}
              </text>
            </g>
          )}
          {hover != null && (
            <g>
              <line x1={xs[hover]} x2={xs[hover]} y1={pad.t} y2={H - pad.b} stroke="var(--ui-ink-3)" strokeWidth={1} />
              <circle cx={xs[hover]} cy={ys[hover]} r={5} fill={color} stroke="var(--ui-surface-2)" strokeWidth={2} />
            </g>
          )}
        </svg>
        {hover != null && (
          <div className="ui-chart-tip" role="status" style={{ left: `${(xs[hover] / W) * 100}%`, top: `${(ys[hover] / H) * 100}%` }}>
            <strong>{formatY(points[hover].y)}</strong>
            <span>{formatX(points[hover].x)}</span>
          </div>
        )}
      </div>
    </div>
  );
}
