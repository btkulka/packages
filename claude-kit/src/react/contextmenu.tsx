import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useUi } from "./context.js";
import type { MenuItem } from "./primitives.js";

// A menu on something in the conversation (a picture, a card): a right-click or
// the menu key with a mouse and keyboard, a press and hold on a touch screen.
// Spread `bind` on the element; draw `menu` anywhere (it goes to the portal).

/** How long a finger stays down before the menu opens, and how far it may wander meanwhile. */
const HOLD_MS = 480;
const SLOP = 10;

/** Presses something inside has taken for its own menu: a picture's in a reply isn't also the reply's. */
const taken = new WeakSet<Event>();
/** Whether it happened in the element itself: React also passes on events from menus drawn in the portal. */
const inside = (e: React.SyntheticEvent) => e.currentTarget.contains(e.target as Node);

export interface ContextMenuBind {
  onContextMenu: (e: React.MouseEvent) => void;
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onPointerLeave: () => void;
  onClickCapture: (e: React.MouseEvent) => void;
}

export function useContextMenu(items: () => MenuItem[], onSelect: (item: MenuItem) => void, width = 220): { bind: ContextMenuBind; menu: ReactNode; open: boolean } {
  const ui = useUi();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | undefined>(undefined);
  /** A hold opened the menu: the click that lifting the finger makes isn't a press on what's under it. */
  const held = useRef(false);

  const drop = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = undefined;
  };
  useEffect(() => drop, []);
  useEffect(() => {
    if (!at) return;
    const down = (e: PointerEvent) => {
      const t = (e.composedPath?.()[0] ?? e.target) as Element;
      if (!t.closest?.("[data-ck-menu], [data-bh-menu]")) setAt(null);
    };
    const close = () => setAt(null);
    document.addEventListener("pointerdown", down, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [at]);

  const bind: ContextMenuBind = {
    onContextMenu: (e) => {
      if (!inside(e)) return;
      e.preventDefault();
      e.stopPropagation();
      drop();
      if (at) return;
      // The menu key says no place: under the element's corner then.
      const r = e.currentTarget.getBoundingClientRect();
      setAt(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 12, y: r.top + 12 });
    },
    onPointerDown: (e) => {
      held.current = false;
      if (e.pointerType === "mouse" || !inside(e) || taken.has(e.nativeEvent)) return;
      taken.add(e.nativeEvent);
      drop();
      const { clientX: x, clientY: y } = e;
      hold.current = {
        x,
        y,
        timer: setTimeout(() => {
          hold.current = undefined;
          held.current = true;
          setAt({ x, y });
        }, HOLD_MS),
      };
    },
    onPointerMove: (e) => {
      const h = hold.current;
      if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > SLOP) drop();
    },
    onPointerUp: drop,
    onPointerCancel: drop,
    onPointerLeave: drop,
    onClickCapture: (e) => {
      if (!held.current) return;
      held.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };

  const menu = at
    ? createPortal(<ui.c.Menu float x={at.x} y={at.y} width={width} items={items()} onSelect={(item: MenuItem) => onSelect(item)} onClose={() => setAt(null)} />, ui.portal())
    : null;
  return { bind, menu, open: !!at };
}
