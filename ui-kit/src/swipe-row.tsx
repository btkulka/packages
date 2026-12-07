import { useEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { cx } from "./hooks.js";
import { swipeFar, swipeOutcome } from "./logic.js";
import { useContextMenu, type MenuSpec } from "./menu.js";
import { EASE, haptic, motion } from "./motion.js";

/** Pointer capture, when the browser has that pointer (a synthetic or stale one throws; the drag still works). */
function capture(el: Element, id: number): void {
  try {
    el.setPointerCapture(id);
  } catch {
    /* no such pointer: follow it without capture */
  }
}

export interface SwipeAction {
  label: string;
  icon?: ReactNode;
  tone?: "good" | "danger" | "accent" | "warn";
  onAction: () => void;
}

/** The far step of a left swipe: past `end`, behind a snag. `confirm` holds the row open on a button saying it. */
export interface SwipeFarAction extends SwipeAction {
  confirm?: string;
}

export interface SwipeRowProps extends Omit<HTMLAttributes<HTMLDivElement>, "onClick" | "children"> {
  /** Revealed by swiping right (it sits at the row's start): "done". */
  start?: SwipeAction;
  /** Revealed by swiping left (at the row's end): "gone". */
  end?: SwipeAction;
  /** Revealed by swiping left further, past a snag the row hits after `end`: "throw out". */
  endFar?: SwipeFarAction;
  /** A tap on the row (it's also Enter and Space when the row has focus). */
  onClick?: () => void;
  /** The row's context menu: long press, right-click, or the menu key. */
  menu?: () => MenuSpec | null;
  children: ReactNode;
  disabled?: boolean;
  /** Share of the width past which letting go commits. */
  threshold?: number;
  /** Spoken name of the row's tap. */
  "aria-label"?: string;
}

/** What a swipe shows under the row: the action's icon, with its name in a tip that pops in beside it (just the name when it has no icon). */
function Reveal({ action }: { action: SwipeAction }) {
  if (!action.icon) return <span>{action.label}</span>;
  return (
    <span className="ui-swipe__icon">
      {action.icon}
      <span className="ui-swipe__tip">{action.label}</span>
    </span>
  );
}

/**
 * A list row you can swipe: right for one action (sage, "used up"), left for another (berry,
 * "tossed"). It follows the finger, buzzes once it's far enough to count, flies off and lets the
 * list fold it away, or springs back. Vertical scrolling is left alone, and a long press opens
 * the row's menu instead. With `endFar`, a left swipe has two steps: past `end` the row snags
 * (it barely moves for a moment), then breaks through to the far action.
 */
export function SwipeRow({ start, end, endFar, onClick, menu, children, disabled, threshold = 0.33, className, ...rest }: SwipeRowProps) {
  const root = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x0: number; y0: number; dx: number; locked: "x" | "y" | null; samples: { x: number; t: number }[]; armed: boolean; far: boolean; snagged: boolean } | null>(null);
  const swallow = useRef(0);
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [dir, setDir] = useState<"start" | "end" | null>(null);
  const [armed, setArmed] = useState(false);
  const [far, setFar] = useState(false);
  const [snagged, setSnagged] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const cm = useContextMenu(menu ?? (() => null), { disabled: !menu });
  useEffect(() => () => void (reset.current && clearTimeout(reset.current)), []);
  const can = !disabled && (start || end);

  const settle = (to = 0) => {
    const f = face.current;
    if (!f) return;
    const from = f.style.transform;
    f.style.transform = to ? `translateX(${to}px)` : "";
    motion(f, [{ transform: from || "none" }, { transform: to ? `translateX(${to}px)` : "none" }], { duration: to ? 180 : 260, easing: EASE });
    if (!to) {
      setDir(null);
      setArmed(false);
      setFar(false);
      setSnagged(false);
      setConfirming(false);
    }
  };

  // Held open on the far step's confirm: a tap anywhere else, or a few seconds, puts it back.
  useEffect(() => {
    if (!confirming) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.querySelector(".ui-swipe__confirm")?.contains(e.target as Node)) {
        swallow.current = Date.now();
        settle(0);
      }
    };
    const t = setTimeout(() => settle(0), 5000);
    document.addEventListener("pointerdown", away, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("pointerdown", away, true);
    };
  }, [confirming]);

  const commit = (action: SwipeAction, to: number) => {
    haptic(12);
    settle(to);
    action.onAction();
    // If the row is still here a moment later (the action didn't remove it), bring it back.
    reset.current = setTimeout(() => settle(0), 700);
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    cm.bind.onPointerDown(e);
    if (!can || confirming || (e.pointerType === "mouse" && e.button !== 0)) return;
    if ((e.target as HTMLElement).closest("button, a, input, select, textarea, [data-no-swipe]")) return;
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, locked: null, samples: [{ x: e.clientX, t: e.timeStamp }], armed: false, far: false, snagged: false };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    cm.bind.onPointerMove(e);
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.locked) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        d.locked = "x";
        capture(e.currentTarget, e.pointerId);
      } else if (Math.abs(dy) > 8) {
        drag.current = null;
        return;
      } else return;
    }
    // No action that way: it gives a little and stops.
    const free = (dx > 0 && start) || (dx < 0 && end);
    const w = root.current!.offsetWidth;
    // Two steps that way: the row follows the snagged track instead of the finger.
    const track = free && dx < 0 && endFar ? swipeFar(-dx, w, { threshold }) : null;
    d.dx = track ? -track.shown : free ? dx : dx / 6;
    d.samples.push({ x: e.clientX, t: e.timeStamp });
    if (d.samples.length > 5) d.samples.shift();
    face.current!.style.transform = `translateX(${d.dx}px)`;
    const nowDir = d.dx > 0 ? "start" : d.dx < 0 ? "end" : null;
    setDir(nowDir);
    const isArmed = !!free && (track ? track.step >= 1 : Math.abs(d.dx) >= w * threshold);
    if (isArmed !== d.armed) {
      d.armed = isArmed;
      setArmed(isArmed);
      if (isArmed) haptic(8);
    }
    const isSnagged = !!track?.snagged;
    if (isSnagged !== d.snagged) {
      d.snagged = isSnagged;
      setSnagged(isSnagged);
      if (isSnagged) haptic(6);
    }
    const isFar = track?.step === 2;
    if (isFar !== d.far) {
      d.far = isFar;
      setFar(isFar);
      if (isFar) haptic(14);
    }
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    cm.bind.onPointerUp();
    const d = drag.current;
    drag.current = null;
    if (!d || d.locked !== "x") return;
    swallow.current = Date.now();
    const s = d.samples;
    const v = s.length > 1 ? (s[s.length - 1].x - s[0].x) / Math.max(1, s[s.length - 1].t - s[0].t) : 0;
    const w = root.current!.offsetWidth;
    const out = e.type === "pointercancel" ? null : swipeOutcome(d.dx, v, w, { threshold });
    if (out === "end" && d.far && endFar) {
      if (!endFar.confirm) return commit(endFar, -w);
      haptic(8);
      setConfirming(true);
      return settle(-Math.round(w * 0.5));
    }
    const action = out === "start" ? start : out === "end" ? end : undefined;
    if (!action) return settle(0);
    commit(action, out === "start" ? w : -w);
  };

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (onClick && (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <div ref={root} className={cx("ui-swipe", dir && `is-${dir}`, armed && "is-armed", (far || confirming) && "is-far", snagged && "is-snagged")}>
      {start && (
        <div className={cx("ui-swipe__under", "ui-swipe__under--start", `ui-tone-${start.tone ?? "good"}`)} aria-hidden="true">
          <Reveal action={start} />
        </div>
      )}
      {end && (
        <div className={cx("ui-swipe__under", "ui-swipe__under--end", `ui-tone-${end.tone ?? "danger"}`)} aria-hidden="true">
          <Reveal action={end} />
        </div>
      )}
      {end && endFar && (
        <div className={cx("ui-swipe__under", "ui-swipe__under--end", "ui-swipe__under--far", `ui-tone-${endFar.tone ?? "danger"}`)} aria-hidden={confirming ? undefined : "true"}>
          {confirming ? (
            <button
              type="button"
              className="ui-swipe__confirm"
              autoFocus
              onClick={() => {
                setConfirming(false);
                commit(endFar, -root.current!.offsetWidth);
              }}
            >
              {endFar.icon}
              <span>{endFar.confirm}</span>
            </button>
          ) : (
            <Reveal action={endFar} />
          )}
        </div>
      )}
      <div
        ref={face}
        className={cx("ui-swipe__face", onClick && "is-tappable", className)}
        role={onClick ? "button" : undefined}
        tabIndex={onClick ? 0 : undefined}
        {...rest}
        data-pressable={menu ? true : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={cm.bind.onPointerLeave}
        onContextMenu={menu ? cm.bind.onContextMenu : undefined}
        onClickCapture={(e) => {
          cm.bind.onClickCapture(e);
          if (Date.now() - swallow.current < 350) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onClick={onClick}
        onKeyDown={keys}
      >
        {children}
      </div>
      {cm.menu}
    </div>
  );
}
