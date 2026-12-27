import { useEffect, useRef, useState } from "react";
import { useUi } from "./context.js";
import { useContextMenu } from "./contextmenu.js";
import type { MenuItem } from "./primitives.js";

// A message's menu: a right-click, or a press and hold on a touch screen. Copy
// first, then what else can be done with it. Spread `props` on the message's
// element (with its own class name added) and draw `menu` beside it.

export interface MessageAction {
  id: string;
  label: string;
  run: () => void;
}

const isTouch = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** What's selected, when some of it is in this message. */
function selectedIn(el: Element): string {
  const s = getSelection();
  return s && !s.isCollapsed && s.rangeCount && s.getRangeAt(0).intersectsNode(el) ? s.toString().trim() : "";
}

export function useMessageMenu(text: string, more: MessageAction[] = []) {
  const ui = useUi();
  const el = useRef<HTMLDivElement>(null);
  /** What the press was on, read as it happens: opening the menu can drop the selection. */
  const on = useRef<{ selection: string; link?: string }>({ selection: "" });
  /** Select text: the message is selectable the phone's way until a press somewhere else. */
  const [selecting, setSelecting] = useState(false);

  useEffect(() => {
    const node = el.current;
    if (!selecting || !node) return;
    getSelection()?.selectAllChildren(node);
    const away = (e: PointerEvent) => {
      if (e.composedPath().includes(node)) return;
      getSelection()?.removeAllRanges();
      setSelecting(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [selecting]);

  const items = (): MenuItem[] => [
    { id: "copy", label: "Copy message" },
    ...(on.current.selection ? [{ id: "selection", label: "Copy selection" }] : []),
    ...(on.current.link ? [{ id: "link", label: "Copy link" }] : []),
    ...(isTouch() ? [{ id: "select", label: "Select text" }] : []),
    ...(more.length ? [{ separator: true }, ...more.map(({ id, label }) => ({ id, label }))] : []),
  ];
  const copy = (what: string, done: string) =>
    void Promise.resolve(ui.copy(what)).then(
      () => ui.toast(done),
      (e) => ui.toast(ui.errorText(e)),
    );
  const { bind, menu } = useContextMenu(items, (item) => {
    if (item.id === "copy") copy(text, "Message copied");
    else if (item.id === "selection") copy(on.current.selection, "Selection copied");
    else if (item.id === "link") copy(on.current.link!, "Link copied");
    else if (item.id === "select") setSelecting(true);
    else more.find((m) => m.id === item.id)?.run();
  });

  const note = (e: React.SyntheticEvent) => {
    // A press in the menu itself comes here too, through React: it isn't one on the message.
    if (!el.current?.contains(e.target as Node)) return;
    on.current = { selection: selectedIn(el.current), link: (e.target as Element).closest?.("a[href]")?.getAttribute("href") ?? undefined };
  };
  const props = {
    ref: el,
    className: `ck-msg${selecting ? " is-selecting" : ""}`,
    // While its text is being selected, a hold is the phone's own.
    ...(selecting
      ? {}
      : {
          ...bind,
          onPointerDown: (e: React.PointerEvent) => (note(e), bind.onPointerDown(e)),
          onContextMenu: (e: React.MouseEvent) => (note(e), bind.onContextMenu(e)),
        }),
  };
  return { props, menu };
}
