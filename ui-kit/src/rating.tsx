import { useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { cx } from "./hooks.js";
import { haptic } from "./motion.js";

export interface StarRatingProps {
  /** `min` to `max`, or null for none yet. A fraction (an average) part-fills a star. */
  value: number | null;
  /** Given, the stars can be tapped: the same value again clears it (null). Left out, they're only shown. */
  onChange?: (v: number | null) => void;
  max?: number;
  /** The lowest a tap gives (a tap left of it gives this). Default: one step. */
  min?: number;
  /** 1 for whole stars, 0.5 for halves (the left half of a star is the half). */
  step?: number;
  /** Star size in px. */
  size?: number;
  /** Spoken name ("Your rating"). */
  label?: string;
  className?: string;
}

const STAR = "M12 3.2l2.7 5.5 6 .9-4.35 4.25 1 6L12 17l-5.35 2.85 1-6L3.3 9.6l6-.9L12 3.2Z";

/** "4.5 stars", "1 star". */
const said = (v: number) => `${v} star${v === 1 ? "" : "s"}`;

/**
 * Stars: tapped (whole or, with `step` 0.5, half stars: the left half of a star is its half; tapping the
 * current value clears it; a mouse previews; it's a slider to the keyboard and screen readers), or read-only,
 * where a fraction part-fills a star.
 */
export function StarRating({ value, onChange, max = 5, step = 1, min = step, size = 22, label = "Rating", className }: StarRatingProps) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? value ?? 0;
  const star = (i: number) => {
    const fill = Math.max(0, Math.min(1, shown - (i - 1)));
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="ui-stars__svg">
        <path d={STAR} className="ui-stars__empty" />
        {fill > 0 && <path d={STAR} className="ui-stars__full" style={fill < 1 ? { clipPath: `inset(0 ${Math.round((1 - fill) * 100)}% 0 0)` } : undefined} />}
      </svg>
    );
  };
  if (!onChange)
    return (
      <span className={cx("ui-stars", "is-static", className)} role="img" aria-label={value === null ? `${label}: none` : `${label}: ${Math.round(value * 10) / 10} of ${max}`}>
        {Array.from({ length: max }, (_, k) => (
          <span key={k}>{star(k + 1)}</span>
        ))}
      </span>
    );
  const snap = (v: number) => Math.min(max, Math.max(min, Math.round(v / step) * step));
  /** The value under the pointer on star `n`: the whole star, or its half when the pointer is on its left half. */
  const at = (n: number, e: ReactPointerEvent<HTMLElement> | ReactMouseEvent<HTMLElement>) => {
    if (step >= 1) return snap(n);
    const r = e.currentTarget.getBoundingClientRect();
    return snap(e.clientX - r.left < r.width / 2 ? n - 0.5 : n);
  };
  const set = (v: number | null) => {
    haptic(6);
    onChange(v);
  };
  const keys = (e: KeyboardEvent<HTMLSpanElement>) => {
    const now = value ?? min - step;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") set(snap(now + step));
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") set(now - step < min ? null : snap(now - step));
    else if (e.key === "Home") set(min);
    else if (e.key === "End") set(max);
    else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") set(null);
    else if (/^[1-9]$/.test(e.key) && Number(e.key) <= max) set(snap(Number(e.key)));
    else return;
    e.preventDefault();
  };
  return (
    <span
      className={cx("ui-stars", className)}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value ?? undefined}
      aria-valuetext={value === null ? "none" : said(value)}
      onKeyDown={keys}
      onPointerLeave={() => setHover(null)}
    >
      {Array.from({ length: max }, (_, k) => {
        const n = k + 1;
        return (
          <button
            key={n}
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="ui-stars__btn"
            onPointerMove={(e) => e.pointerType === "mouse" && setHover(at(n, e))}
            onClick={(e) => {
              const v = at(n, e);
              set(value === v ? null : v);
            }}
          >
            {star(n)}
          </button>
        );
      })}
    </span>
  );
}
