import { cloneElement, isValidElement, useEffect, useId, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "./button.js";
import { cx } from "./hooks.js";
import { Sheet } from "./sheet.js";

/* -------------------------------------------------------------------- tip */

let lastTipHidden = 0;
const canHover = () => typeof matchMedia === "function" && matchMedia("(hover: hover)").matches;

export interface TipProps {
  /** What it says. */
  text: ReactNode;
  /** The thing it's about (an icon button). */
  children: ReactNode;
  side?: "top" | "bottom";
  /** Before it shows on hover, ms. Default 450 (none when another tip just closed). */
  delay?: number;
  className?: string;
}

/**
 * A styled tooltip: on hover after 450ms (at once when another just showed) and on keyboard focus, never for the
 * focus a tap leaves behind. Touch screens rely on the control's own aria-label.
 */
export function Tip({ text, children, side = "top", delay = 450, className }: TipProps) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const id = useId();
  const show = () => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: r.left + r.width / 2, y: side === "top" ? r.top : r.bottom });
  };
  const schedule = () => {
    if (!canHover()) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(show, performance.now() - lastTipHidden < 400 ? 0 : delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    if (pos) lastTipHidden = performance.now();
    setPos(null);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pos) return;
    const off = () => hide();
    window.addEventListener("scroll", off, true);
    return () => window.removeEventListener("scroll", off, true);
  });
  const child = isValidElement(children) ? cloneElement(children as ReactElement<{ "aria-describedby"?: string }>, { "aria-describedby": pos ? id : undefined }) : children;
  return (
    <span
      ref={ref}
      className={cx("ui-tipwrap", className)}
      onMouseEnter={schedule}
      onMouseLeave={hide}
      onFocus={(e) => (e.target as Element).matches?.(":focus-visible") && show()}
      onBlur={hide}
      onPointerDown={hide}
    >
      {child}
      {pos &&
        createPortal(
          <div id={id} className={cx("ui-tip", `ui-tip--${side}`)} role="tooltip" style={{ left: pos.x, top: pos.y }}>
            {text}
          </div>,
          document.body,
        )}
    </span>
  );
}

/* ------------------------------------------------------------------- card */

export interface CardProps {
  title?: ReactNode;
  sub?: ReactNode;
  /** Beside the title (a menu, a button). */
  actions?: ReactNode;
  children?: ReactNode;
  /** Less padding. */
  tight?: boolean;
  /** The heading's level. Default 2. */
  level?: 2 | 3 | 4;
  as?: "section" | "div" | "article";
  className?: string;
  style?: CSSProperties;
}

/** A surface for a group of things: an optional head (title, a line under it, actions) over its content. */
export function Card({ title, sub, actions, children, tight, level = 2, as: As = "section", className, style }: CardProps) {
  const H = `h${level}` as "h2";
  return (
    <As className={cx("ui-card", tight && "ui-card--tight", className)} style={style}>
      {(title || actions) && (
        <div className="ui-card__head">
          <div className="ui-card__titles">
            {title && <H className="ui-card__title">{title}</H>}
            {sub && <div className="ui-card__sub">{sub}</div>}
          </div>
          {actions && <div className="ui-card__actions">{actions}</div>}
        </div>
      )}
      {children}
    </As>
  );
}

/* ---------------------------------------------------------------- confirm */

export interface ConfirmProps {
  title: ReactNode;
  message?: ReactNode;
  /** Default "Delete". */
  confirmLabel?: ReactNode;
  cancelLabel?: ReactNode;
  /** Runs, then the sheet closes. A promise keeps the button busy until it settles. */
  onConfirm: () => unknown;
  onClose: () => void;
  /** The confirm button in danger red (default) or primary. */
  danger?: boolean;
}

/**
 * Asking before something that can't be taken back, in a sheet: Cancel and the action. For a quick one in place,
 * ConfirmButton's two taps do without a sheet.
 */
export function Confirm({ title, message, confirmLabel = "Delete", cancelLabel = "Cancel", onConfirm, onClose, danger = true }: ConfirmProps) {
  const [busy, setBusy] = useState(false);
  const go = useRef<HTMLButtonElement>(null);
  return (
    <Sheet
      title={title}
      onClose={onClose}
      initialFocus={go}
      footer={
        <>
          <Button variant="quiet" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            ref={go}
            variant={danger ? "danger" : "primary"}
            busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
                onClose();
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message && <p className="ui-confirm__text">{message}</p>}
    </Sheet>
  );
}
