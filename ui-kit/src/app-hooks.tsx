import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLatest } from "./hooks.js";
import { useToasts, type ToastOptions } from "./toast.js";

// The hooks every app on app-server copies: a data revision that tells every view to load again, views that
// load with it, actions that report their errors (and offer Undo) through the kit's toasts, per-device
// preferences, media queries, page shortcuts and Escape.

/* -------------------------------------------------------------- revision */

// One revision for the page. Anything that changed data under what's on screen (an Undo, another device's edit
// found by polling, the page back after a long while away) bumps it, and every useAsync loads again. Kept on
// globalThis so the ESM and CommonJS copies of the kit share it.
interface RevisionStore {
  value: number;
  listeners: Set<() => void>;
}
const REV_KEY = Symbol.for("@btkulka/ui-kit/revision");
const store: RevisionStore = ((globalThis as Record<symbol, unknown>)[REV_KEY] as RevisionStore | undefined) ?? ((globalThis as Record<symbol, unknown>)[REV_KEY] = { value: 0, listeners: new Set() } as RevisionStore);

/** Everything on screen loads again. */
export function bumpRevision(): void {
  store.value++;
  for (const l of [...store.listeners]) l();
}
/** The revision as it stands (outside React). */
export const getRevision = (): number => store.value;
const subscribeRevision = (l: () => void) => {
  store.listeners.add(l);
  return () => void store.listeners.delete(l);
};
/** The revision, re-rendering when it moves. */
export function useRevision(): number {
  return useSyncExternalStore(subscribeRevision, getRevision, getRevision);
}

export interface RevisionPollOptions {
  /** How often to ask while the page is in view. Default 4000. */
  intervalMs?: number;
  enabled?: boolean;
}

/**
 * Keeps every open page (two phones, a desktop, a Benhäus tab) current: asks the server for its data revision
 * every few seconds while the page is visible, and at once when it comes back into view or gets focus; when the
 * number moves, bumps the revision. A failed ask is quiet (the next one tries again). Mount it once, in the App.
 * `fetchRev` answers a number or `{ rev }` (GET /api/rev).
 */
export function useRevisionPoll(fetchRev: () => Promise<number | { rev: number }>, o: RevisionPollOptions = {}): void {
  const fetcher = useLatest(fetchRev);
  const { intervalMs = 4000, enabled = true } = o;
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let server: number | null = null;
    const check = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      try {
        const r = await fetcher.current();
        const rev = typeof r === "number" ? r : r.rev;
        if (stopped) return;
        if (server !== null && rev !== server) bumpRevision();
        server = rev;
      } catch {
        /* offline for a moment; the next tick tries again */
      }
    };
    void check();
    const timer = setInterval(() => void check(), intervalMs);
    const onShow = () => void check();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [fetcher, intervalMs, enabled]);
}

/** Back in view after `afterMs` or more away (the phone asleep, an edit made on the desktop): everything loads again. Mount it once. */
export function useStaleOnReturn(afterMs = 60_000): void {
  useEffect(() => {
    let hiddenAt = 0;
    const on = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > afterMs) bumpRevision();
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [afterMs]);
}

/* ----------------------------------------------------------------- async */

export interface Async<T> {
  data: T | undefined;
  /** The failure's message, or null. */
  error: string | null;
  loading: boolean;
  /** Load again now. */
  reload: () => Promise<void>;
  /** Put in data of your own (what a write answered with). */
  set: (next: T | ((prev: T | undefined) => T)) => void;
  /** The same as set (useLoad's old name). */
  setData: (next: T | ((prev: T | undefined) => T)) => void;
}

export interface AsyncOptions {
  /** Load again whenever the revision moves. Default true. */
  revision?: boolean;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Loads on mount, whenever `deps` change, and whenever the revision moves; keeps the last result while it
 * loads again (no flash), and drops an answer that a newer load overtook.
 */
export function useAsync<T>(fn: () => Promise<T>, deps: readonly unknown[] = [], o: AsyncOptions = {}): Async<T> {
  const rev = useRevision();
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useLatest(fn);
  const seq = useRef(0);
  const alive = useRef(true);
  // Set again on every mount: React's StrictMode unmounts and mounts once more in development, and a flag left
  // false by that first cleanup would drop every answer.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = useCallback(async () => {
    const my = ++seq.current;
    setLoading(true);
    try {
      const d = await fnRef.current();
      if (my === seq.current && alive.current) {
        setData(() => d);
        setError(null);
      }
    } catch (e) {
      if (my === seq.current && alive.current) setError(message(e));
    } finally {
      if (my === seq.current && alive.current) setLoading(false);
    }
  }, [fnRef]);
  const watched = o.revision === false ? 0 : rev;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void run(), [...deps, watched]);
  const set = setData as Async<T>["set"];
  return { data, error, loading, reload: run, set, setData: set };
}

/** useAsync by its other name: `const { data, error, reload } = useLoad(() => api.kitchen())`. */
export const useLoad = useAsync;

/* ---------------------------------------------------------------- action */

/** An Undo: puts a change back. Resolving to text shows it ("Undone: Logged Run"). */
export type UndoFn = () => unknown;

export interface Notify {
  /** A toast; with an undo, an Undo button that runs it and then loads everything again. */
  show: (text: ReactNode, undo?: UndoFn | null, options?: ToastOptions) => void;
  /** The error's message as an error toast. */
  fail: (e: unknown) => void;
}

export interface NotifyOptions {
  /** The button's word. Default "Undo". */
  undoLabel?: string;
  /** An icon on error toasts. */
  errorIcon?: ReactNode;
  /** After an Undo worked. Default: bumpRevision. */
  afterUndo?: () => void;
}

/** The app's toasts with Undo, on the kit's ToastProvider: show(text, undo) and fail(e). */
export function useNotify(o: NotifyOptions = {}): Notify {
  const toasts = useToasts();
  const { undoLabel = "Undo", errorIcon, afterUndo = bumpRevision } = o;
  return useMemo(() => {
    const fail = (e: unknown) => void toasts.show(message(e), { tone: "error", icon: errorIcon });
    const show: Notify["show"] = (text, undo, options = {}) => {
      if (!undo) return void toasts.show(text, options);
      toasts.show(text, {
        ...options,
        action: {
          label: undoLabel,
          onAction: () => {
            Promise.resolve()
              .then(undo)
              .then((said) => {
                afterUndo();
                if (typeof said === "string" && said) toasts.show(said, {});
              })
              .catch(fail);
          },
        },
      });
    };
    return { show, fail };
  }, [toasts, undoLabel, errorIcon, afterUndo]);
}

export interface ActionDone<T> {
  /** What the toast says when it worked (left out: no toast). */
  ok?: ReactNode | ((result: T) => ReactNode);
  /** The Undo for this run, from its result (wins over the hook's takeUndo): `undo: (r) => () => api.restore(r.items)`. */
  undo?: (result: T) => UndoFn | null | undefined;
  /** Bump the revision after it worked (default: the hook's `refresh`). */
  refresh?: boolean;
}

export interface UseActionOptions extends NotifyOptions {
  /** Bump the revision after every action that worked, so every view loads again. Default true. */
  refresh?: boolean;
  /**
   * The Undo the latest write left behind, taken once: called before each action (to clear) and after it.
   * With app-server/client's `takeChange` and an undo route:
   * `() => { const c = api.takeChange(); return c && (async () => (await undo(c.batch)).label) }`.
   */
  takeUndo?: () => UndoFn | null | undefined;
}

/**
 * Runs an API call: busy while it runs, its error as a toast (resolving undefined), its result otherwise.
 * `run(fn, "Logged")` toasts on success, with Undo when there is one; then every view loads again.
 */
export function useAction(o: UseActionOptions = {}) {
  const notify = useNotify(o);
  const opts = useLatest(o);
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, done?: ReactNode | ActionDone<T>): Promise<T | undefined> => {
      const d: ActionDone<T> = done != null && typeof done === "object" && !Array.isArray(done) && ("ok" in done || "undo" in done || "refresh" in done) ? (done as ActionDone<T>) : { ok: done as ReactNode };
      const { refresh = true, takeUndo } = opts.current;
      setBusy(true);
      takeUndo?.();
      try {
        const r = await fn();
        const left = takeUndo?.() ?? null;
        const undo = (d.undo ? d.undo(r) : null) ?? left;
        if (d.refresh ?? refresh) bumpRevision();
        const text = typeof d.ok === "function" ? (d.ok as (r: T) => ReactNode)(r) : d.ok;
        if (text != null && text !== false && text !== "") notify.show(text, undo ?? null);
        return r;
      } catch (e) {
        notify.fail(e);
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [notify, opts],
  );
  return { run, busy, notify };
}

/* ------------------------------------------------------------- persisted */

export interface PersistedOptions<T> {
  /** Reads what was stored (already JSON-parsed); throw or return undefined to fall back to the initial value. */
  parse?: (stored: unknown) => T | undefined;
  /** What to store; null removes the key (an empty list). Default the value itself. */
  serialize?: (value: T) => unknown;
  /** A stored object is spread over the initial one, so a key added later gets its default. Default true. */
  merge?: boolean;
  /** Default localStorage; sessionStorage works too. */
  storage?: () => Storage | null | undefined;
  /** Follow changes made in other tabs. Default false. */
  sync?: boolean;
}

const local = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

/**
 * A per-device value (a sort, a filter, a tab, a draft list) kept in localStorage as JSON. Storage failing
 * (private mode, a full quota) is silent: it is a convenience.
 */
export function usePersisted<T>(key: string, initial: T | (() => T), o: PersistedOptions<T> = {}): [T, (next: T | ((prev: T) => T)) => void] {
  const opts = useLatest(o);
  const read = useCallback((): T => {
    const init = typeof initial === "function" ? (initial as () => T)() : initial;
    try {
      const raw = (opts.current.storage ?? local)()?.getItem(key);
      if (raw == null) return init;
      const json = JSON.parse(raw) as unknown;
      const parsed = opts.current.parse ? opts.current.parse(json) : (json as T);
      if (parsed === undefined) return init;
      const objects = (opts.current.merge ?? true) && parsed && typeof parsed === "object" && !Array.isArray(parsed) && init && typeof init === "object" && !Array.isArray(init);
      return objects ? ({ ...init, ...parsed } as T) : parsed;
    } catch {
      return init;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const [value, setValue] = useState<T>(read);
  const first = useRef(true);
  const lastKey = useRef(key);
  useEffect(() => {
    if (lastKey.current !== key) {
      lastKey.current = key;
      setValue(read());
    }
  }, [key, read]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    try {
      const s = (opts.current.storage ?? local)();
      const out = opts.current.serialize ? opts.current.serialize(value) : value;
      if (out === null) s?.removeItem(key);
      else s?.setItem(key, JSON.stringify(out));
    } catch {
      /* per-device convenience only */
    }
  }, [key, value, opts]);
  useEffect(() => {
    if (!o.sync || typeof window === "undefined") return;
    const on = (e: StorageEvent) => e.key === key && setValue(read());
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, [key, o.sync, read]);
  return [value, setValue];
}

/** usePersisted by habit-tracker's name for it. */
export const useLocalPref = usePersisted;

/* ----------------------------------------------------------------- media */

/** Whether a media query matches, following it as the window changes (false where there is no window). */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      if (typeof matchMedia !== "function") return () => {};
      const m = matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => typeof matchMedia === "function" && matchMedia(query).matches,
    () => false,
  );
}

/* ------------------------------------------------------------- shortcuts */

export interface Combo {
  key: string;
  mod: boolean;
  shift: boolean;
  alt: boolean;
  /** "ctrl+…" or "meta+…" named the exact key rather than "mod". */
  ctrl: boolean;
  meta: boolean;
}

const KEY_NAMES: Record<string, string> = { space: " ", spacebar: " ", esc: "escape", plus: "+", comma: ",", left: "arrowleft", right: "arrowright", up: "arrowup", down: "arrowdown", del: "delete" };

/** "mod+k", "shift+?", "ArrowLeft", "space", "ctrl+plus" into its parts. "mod" is Ctrl or ⌘. */
export function parseCombo(combo: string): Combo {
  const parts = combo.toLowerCase().trim().split("+");
  let key = parts.pop() ?? "";
  if (key === "" && combo.endsWith("+")) {
    key = "+";
    parts.pop();
  }
  key = KEY_NAMES[key] ?? key;
  return { key, mod: parts.includes("mod"), shift: parts.includes("shift"), alt: parts.includes("alt"), ctrl: parts.includes("ctrl"), meta: parts.includes("meta") || parts.includes("cmd") };
}

/**
 * Whether a key press is this combo, as useHotkey matches: modifiers not named must be up, except Shift ("?" is
 * typed with Shift, so an unnamed Shift is allowed; a named one is required).
 */
export function matchCombo(c: Combo, e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">): boolean {
  if (e.key.toLowerCase() !== c.key) return false;
  if (c.ctrl || c.meta) {
    if (c.ctrl !== e.ctrlKey || c.meta !== e.metaKey) return false;
  } else if (c.mod !== (e.ctrlKey || e.metaKey)) return false;
  if (c.alt !== e.altKey) return false;
  if (c.shift && !e.shiftKey) return false;
  return true;
}

const INPUTS = "input, textarea, select";
const INTERACTIVE = 'input, textarea, select, button, a[href], [role="button"], [role="menu"], [role="menuitem"], [role="dialog"], [role="slider"]';

/** The element a key press really started on, through shadow roots. */
const origin = (e: KeyboardEvent): Element | null => {
  const first = e.composedPath?.()[0] ?? e.target;
  return first instanceof Element ? first : null;
};

export interface ShortcutOptions {
  enabled?: boolean;
  /**
   * Where keys are left alone: "inputs" (typing in a field; the default), "interactive" (fields, buttons, links,
   * menus and dialogs, which use the keys themselves), or "none".
   */
  ignore?: "inputs" | "interactive" | "none";
  /** Fire while a kit sheet is open. Default false. */
  inSheets?: boolean;
  /** Fire again while a key is held. Default false. */
  allowRepeat?: boolean;
  /** Listen in the capture phase, before the page's own handlers (and stop them when handled). Default false. */
  capture?: boolean;
}

/** A combo (or several, "arrowleft, a") and what it does. Returning false means not handled: the key goes on as usual. */
export type ShortcutMap = Record<string, ((e: KeyboardEvent) => void | boolean) | null | undefined | false>;

/**
 * A page's keyboard shortcuts in one place: `useKeyboardShortcuts({ "/": focusSearch, "mod+k": openPalette,
 * "arrowleft, a": prev, "1": () => go("curate") })`. Ignored while typing (or on any control, with
 * ignore "interactive"), under a sheet, and on a held key, unless asked otherwise. A handled key's default is
 * prevented. The map is read when a key is pressed, so it can be a fresh object every render.
 */
export function useKeyboardShortcuts(map: ShortcutMap, o: ShortcutOptions = {}): void {
  const current = useLatest(map);
  const { enabled = true, ignore = "inputs", inSheets = false, allowRepeat = false, capture = false } = o;
  useEffect(() => {
    if (!enabled) return;
    const cache = new Map<string, Combo[]>();
    const combos = (spec: string): Combo[] => {
      let c = cache.get(spec);
      if (!c) cache.set(spec, (c = (spec.length > 1 && spec.includes(",") ? spec.split(",").map((s) => s.trim()).filter(Boolean) : [spec]).map(parseCombo)));
      return c;
    };
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || (e.repeat && !allowRepeat)) return;
      const el = origin(e);
      if (ignore !== "none" && el && ((el as HTMLElement).isContentEditable || el.closest(ignore === "inputs" ? INPUTS : INTERACTIVE))) return;
      if (!inSheets && document.body.classList.contains("ui-sheet-open")) return;
      for (const [spec, fn] of Object.entries(current.current)) {
        if (!fn || !combos(spec).some((c) => matchCombo(c, e))) continue;
        if (fn(e) === false) continue;
        e.preventDefault();
        if (capture) e.stopPropagation();
        return;
      }
    };
    window.addEventListener("keydown", on, capture);
    return () => window.removeEventListener("keydown", on, capture);
  }, [current, enabled, ignore, inSheets, allowRepeat, capture]);
}

/** Calls back on Escape (from anywhere, fields included) while enabled: `useEscapeKey(close, open)`. */
export function useEscapeKey(handler: (e: KeyboardEvent) => void, enabled = true): void {
  const h = useLatest(handler);
  useEffect(() => {
    if (!enabled) return;
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing) h.current(e);
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  }, [enabled, h]);
}
