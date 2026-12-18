import { useState, type MouseEvent } from "react";
import { cx } from "../hooks.js";
import { ACCENT, tint } from "./util.js";

export interface SparkPoint {
  value: number;
  /** Said when hovered ("12 Dec"). */
  label?: string;
}

export interface SparklineProps {
  /** Oldest first: numbers, or points with a label. */
  points: readonly (number | SparkPoint)[];
  /** Spoken name ("Bench press, last 8 sessions"). */
  label?: string;
  /** Default 96 × 28. With `fluid`, the drawing's box: it stretches to its container's width. */
  width?: number;
  height?: number;
  /** Stretch to the container (preserveAspectRatio none), as a tile's trend does. */
  fluid?: boolean;
  /** The line. Default the ink's quieter step, so the latest point in `lastColor` stands out. */
  color?: string;
  /** The latest point. Default the accent. */
  lastColor?: string;
  /** A wash under the line. */
  area?: boolean;
  /** Fixed ends for the scale (default: the points' own range). */
  min?: number;
  max?: number;
  /** Follows the pointer: the point under it, or null when it leaves. Turns on the crosshair. */
  onHover?: (point: SparkPoint | null, index: number | null) => void;
  className?: string;
}

const PAD = 4;

/** A small trend line: the latest point marked, a crosshair on hover when asked. One point is a dot; none, an empty box. */
export function Sparkline({ points, label, width = 96, height = 28, fluid, color = "var(--ui-ink-3)", lastColor = ACCENT, area, min, max, onHover, className }: SparklineProps) {
  const [hover, setHover] = useState<number | null>(null);
  const pts: SparkPoint[] = points.map((p) => (typeof p === "number" ? { value: p } : p));
  const W = width;
  const H = height;
  const common = {
    className: cx("ui-spark", fluid && "ui-spark--fluid", className),
    viewBox: `0 0 ${W} ${H}`,
    width: fluid ? undefined : W,
    height: fluid ? undefined : H,
    preserveAspectRatio: fluid ? "none" : undefined,
    role: label ? "img" : undefined,
    "aria-label": label,
    "aria-hidden": label ? undefined : true,
  } as const;
  if (pts.length < 2) {
    return (
      <svg {...common}>
        <line x1={PAD} x2={W - PAD} y1={H / 2} y2={H / 2} stroke="var(--ui-line-2)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {pts.length === 1 && <circle cx={W - PAD} cy={H / 2} r={2.75} fill={lastColor} />}
      </svg>
    );
  }
  const values = pts.map((p) => p.value);
  const lo = min ?? Math.min(...values);
  const hi = max ?? Math.max(...values);
  const span = hi - lo || 1;
  const last = pts.length - 1;
  const x = (i: number) => PAD + (i * (W - PAD * 2)) / last;
  const y = (v: number) => H - PAD - ((Math.max(lo, Math.min(hi, v)) - lo) / span) * (H - PAD * 2);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const move = (e: MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const rel = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(last, Math.round(((rel - PAD) / (W - PAD * 2)) * last)));
    if (i !== hover) {
      setHover(i);
      onHover?.(pts[i], i);
    }
  };
  const leave = () => {
    setHover(null);
    onHover?.(null, null);
  };
  return (
    <svg {...common} onMouseMove={onHover ? move : undefined} onMouseLeave={onHover ? leave : undefined}>
      {area && <path d={`${d} L${x(last).toFixed(1)},${H} L${x(0).toFixed(1)},${H} Z`} fill={tint(color, 0.12)} stroke="none" />}
      <path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      {hover !== null && hover !== last && (
        <>
          <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} stroke="var(--ui-line-2)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <circle cx={x(hover)} cy={y(pts[hover].value)} r={2.5} fill={color} />
        </>
      )}
      <circle cx={x(last)} cy={y(pts[last].value)} r={2.75} fill={lastColor} />
    </svg>
  );
}
