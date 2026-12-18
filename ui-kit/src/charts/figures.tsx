import { useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "../hooks.js";
import { Sparkline, type SparkPoint } from "./sparkline.js";
import { ACCENT, tint } from "./util.js";

/* ------------------------------------------------------------------- ring */

export interface RingProps {
  /** 0..1 (clamped). */
  fraction: number;
  /** Default the accent; the track is a light step of it. */
  color?: string;
  /** px. Default 44. */
  size?: number;
  stroke?: number;
  /** In the middle (a count, an icon). */
  children?: ReactNode;
  /** Past a limit: drawn in `overColor` (default danger). */
  over?: boolean;
  overColor?: string;
  /** Spoken ("3 of 5 this week"). Left out: hidden from screen readers (say it beside it). */
  label?: string;
  className?: string;
}

/** A progress ring: the fill in one hue, the track a lighter step of it, something in the middle. */
export function Ring({ fraction, color = ACCENT, size = 44, stroke = 5, children, over, overColor = "var(--ui-danger)", label, className }: RingProps) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return (
    <span className={cx("ui-ring", className)} style={{ width: size, height: size, fontSize: size >= 60 ? 14 : 11 }} role={label ? "img" : undefined} aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tint(color, 0.18)} strokeWidth={stroke} />
        <circle className="ui-ring__fill" cx={size / 2} cy={size / 2} r={r} fill="none" stroke={over ? overColor : color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${c * f} ${c}`} />
      </svg>
      {children != null && <span className="ui-ring__label">{children}</span>}
    </span>
  );
}

/* ------------------------------------------------------------------ meter */

export interface MeterProps {
  /** 0..1 (clamped). */
  fraction: number;
  color?: string;
  /** px. Default 6. */
  height?: number;
  over?: boolean;
  overColor?: string;
  /** Spoken name; the bar is a progressbar with its percentage. */
  label?: string;
  className?: string;
}

/** A thin progress bar: one hue on a light step of it. */
export function Meter({ fraction, color = ACCENT, height = 6, over, overColor = "var(--ui-danger)", label, className }: MeterProps) {
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return (
    <div className={cx("ui-meter", className)} style={{ height, background: tint(color, 0.18) }} role="progressbar" aria-label={label} aria-valuenow={Math.round(f * 100)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${f * 100}%`, background: over ? overColor : color }} />
    </div>
  );
}

/* --------------------------------------------------------------- stat tile */

export interface StatDelta {
  /** Signed change: its sign picks ▲ or ▼ and whether it's good. */
  value: number;
  /** How it's said ("+1.2 kg"); default the number with its sign. */
  text?: ReactNode;
  /** Against what ("vs 2 Dec"). */
  against?: ReactNode;
  /** Up is good (default) or down is (a weight, a spend). */
  upIsGood?: boolean;
}

export interface StatTileProps {
  label: ReactNode;
  value: ReactNode;
  /** Small, after the value ("kg", "days"). */
  unit?: ReactNode;
  /** A line under it ("12 this month"). */
  sub?: ReactNode;
  /** A change: a signed StatDelta (coloured good or bad), or words of your own with `deltaDir`. */
  delta?: StatDelta | ReactNode;
  deltaDir?: "up" | "down" | "flat";
  /** Above the label (a site's name). */
  eyebrow?: ReactNode;
  /** Top right (when it was taken). */
  caption?: ReactNode;
  /** A trend under it; hovering shows that point's value in place of the delta. */
  spark?: readonly (number | SparkPoint)[];
  sparkColor?: string;
  /** How a hovered point is said. Default: its value, then its label. */
  formatPoint?: (p: SparkPoint) => ReactNode;
  /** Bigger: the one that matters most. */
  hero?: boolean;
  className?: string;
  style?: CSSProperties;
}

const isDelta = (d: unknown): d is StatDelta => !!d && typeof d === "object" && "value" in d && typeof (d as StatDelta).value === "number";

/** A number with its label: a change against before, a line under it, and an optional trend. */
export function StatTile({ label, value, unit, sub, delta, deltaDir, eyebrow, caption, spark, sparkColor, formatPoint, hero, className, style }: StatTileProps) {
  const [hover, setHover] = useState<SparkPoint | null>(null);
  let deltaNode: ReactNode = null;
  let tone = deltaDir ?? "";
  if (hover) {
    deltaNode = formatPoint ? formatPoint(hover) : (
      <>
        <b>{hover.value}</b>
        {hover.label ? ` on ${hover.label}` : ""}
      </>
    );
    tone = "";
  } else if (isDelta(delta)) {
    if (delta.value === 0) {
      deltaNode = <>No change{delta.against ? <> {delta.against}</> : null}</>;
      tone = "flat";
    } else {
      const good = delta.value > 0 === (delta.upIsGood ?? true);
      tone = good ? "good" : "bad";
      deltaNode = (
        <>
          <b>
            {delta.value > 0 ? "▲" : "▼"} {delta.text ?? (delta.value > 0 ? `+${delta.value}` : String(delta.value))}
          </b>
          {delta.against ? <> {delta.against}</> : null}
        </>
      );
    }
  } else if (delta != null && delta !== false) deltaNode = delta;
  return (
    <div className={cx("ui-stat", hero && "ui-stat--hero", className)} style={style}>
      {(eyebrow || caption) && (
        <div className="ui-stat__top">
          {eyebrow && <span className="ui-stat__eyebrow">{eyebrow}</span>}
          {caption && <span className="ui-stat__caption">{caption}</span>}
        </div>
      )}
      <span className="ui-stat__label">{label}</span>
      <span className="ui-stat__value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
      {deltaNode != null && <span className={cx("ui-stat__delta", tone && `is-${tone}`)}>{deltaNode}</span>}
      {sub && <span className="ui-stat__sub">{sub}</span>}
      {spark && (
        <div className="ui-stat__spark">
          <Sparkline points={spark} fluid width={200} height={40} color={sparkColor} onHover={(p) => setHover(p)} />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ ranked bars */

export interface RankedRow {
  name: ReactNode;
  value: number;
  /** After the value, dimmer ("4 trips"). */
  sub?: ReactNode;
  color?: string;
  /** React key; default the name when it's text. */
  id?: string | number;
}

export interface RankedBarsProps {
  rows: readonly RankedRow[];
  /** How a value is said. Default the number. */
  format?: (v: number) => string;
  /** The full bar. Default the largest value. */
  max?: number;
  color?: string;
  /** Each row's title says its share of the total. Default true. */
  share?: boolean;
  /** Spoken name of the list. */
  label: string;
  onPick?: (row: RankedRow, index: number) => void;
  className?: string;
}

/** Ranked bars: the name, a bar, the amount at its tip; a row's title gives its share of the whole. */
export function RankedBars({ rows, format = String, max, color = ACCENT, share = true, label, onPick, className }: RankedBarsProps) {
  const top = Math.max(1e-9, max ?? Math.max(0, ...rows.map((r) => r.value)));
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  return (
    <ul className={cx("ui-ranked", className)} aria-label={label}>
      {rows.map((r, i) => {
        const text = typeof r.name === "string" ? r.name : "";
        const title = share ? `${text ? `${text}: ` : ""}${format(r.value)}, ${Math.round((r.value / total) * 100)}% of it` : undefined;
        const body = (
          <>
            <span className="ui-ranked__name">{r.name}</span>
            <span className="ui-ranked__track">
              <span className="ui-ranked__bar" style={{ width: `${Math.max(0, Math.min(1, r.value / top)) * 100}%`, background: r.color ?? color }} />
              <span className="ui-ranked__value">
                {format(r.value)}
                {r.sub != null && <span className="ui-ranked__sub"> · {r.sub}</span>}
              </span>
            </span>
          </>
        );
        return (
          <li key={r.id ?? (text || i)} title={title}>
            {onPick ? (
              <button type="button" className="ui-ranked__row" onClick={() => onPick(r, i)}>
                {body}
              </button>
            ) : (
              <span className="ui-ranked__row">{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
