import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx } from "./hooks.js";
import { haptic } from "./motion.js";

export interface CheckProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** What checking it means, for screen readers ("Used up spinach"). */
  label: string;
  size?: number;
  tone?: "good" | "accent";
  disabled?: boolean;
  /** Keep the click from reaching a tappable row underneath (on by default). */
  isolate?: boolean;
  className?: string;
  /**
   * Given, holding it for `holdMs` does this instead of a tap (a ring fills while it's held, it buzzes when
   * it fires); a short press still calls onChange. Shift+Enter or Shift+Space holds from the keyboard.
   */
  onHold?: () => void;
  holdMs?: number;
}

/** The round checkbox: the tick draws itself and the circle fills; a 44px target around a 30px circle. */
export function Check({ checked, onChange, label, size = 30, tone = "good", disabled, isolate = true, className, onHold, holdMs = 650 }: CheckProps) {
  const [pop, setPop] = useState(false);
  const [holding, setHolding] = useState(false);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const fired = useRef(0);
  const stop = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
    setHolding(false);
  };
  useEffect(() => stop, []);
  useEffect(() => {
    if (!pop) return;
    const t = setTimeout(() => setPop(false), 320);
    return () => clearTimeout(t);
  }, [pop]);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cx("ui-check", `ui-tone-${tone}`, checked && "is-on", pop && "is-popping", holding && "is-holding", className)}
      style={{ "--ui-check-size": `${size}px`, "--ui-hold-ms": `${holdMs}ms` } as CSSProperties}
      onClick={(e) => {
        if (isolate) e.stopPropagation();
        // The click that ends a hold already did its thing.
        if (Date.now() - fired.current < 600) return;
        if (!checked) {
          setPop(true);
          haptic(8);
        }
        onChange(!checked);
      }}
      onPointerDown={(e) => {
        if (isolate) e.stopPropagation();
        if (!onHold || disabled || e.button > 0) return;
        stop();
        setHolding(true);
        hold.current = {
          x: e.clientX,
          y: e.clientY,
          timer: setTimeout(() => {
            hold.current = null;
            setHolding(false);
            fired.current = Date.now();
            setPop(true);
            haptic([10, 40, 14]);
            onHold();
          }, holdMs),
        };
      }}
      onPointerMove={(e) => {
        const h = hold.current;
        if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 12) stop();
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onContextMenu={onHold ? (e) => e.preventDefault() : undefined}
      onKeyDown={(e) => {
        if (onHold && e.shiftKey && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          e.stopPropagation();
          fired.current = Date.now();
          onHold();
        }
      }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} />
      </svg>
    </button>
  );
}

export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}

/** An on/off switch whose thumb slides and squishes while pressed. */
export function Switch({ checked, onChange, label, disabled, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cx("ui-switch", checked && "is-on", className)}
      onClick={(e) => {
        e.stopPropagation();
        haptic(6);
        onChange(!checked);
      }}
    >
      <span className="ui-switch__thumb" aria-hidden="true" />
    </button>
  );
}

export interface SwitchRowProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  /** good: a tinted card (a choice in a sheet); plain: a bare row (a setting in a card). */
  variant?: "good" | "plain";
  className?: string;
}

/** A setting as one big target: the whole row flips the switch at its end. */
export function SwitchRow({ checked, onChange, title, description, icon, disabled, variant = "good", className }: SwitchRowProps) {
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <button
      ref={ref}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className={cx("ui-switch-row", `ui-switch-row--${variant}`, checked && "is-on", className)}
      onClick={() => {
        haptic(6);
        onChange(!checked);
      }}
    >
      {icon && <span className="ui-switch-row__icon">{icon}</span>}
      <span className="ui-switch-row__text">
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </span>
      <span className={cx("ui-switch", checked && "is-on")} aria-hidden="true">
        <span className="ui-switch__thumb" />
      </span>
    </button>
  );
}
