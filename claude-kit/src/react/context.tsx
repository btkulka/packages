import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createClaudeStore, type ClaudeSnapshot, type ClaudeStore } from "../client/index.js";
import type { ChatItem, ChatJob, ChatState, ClaudeMode, ClaudeTransport } from "../types.js";
import { relTime, showPath } from "../words.js";
import { builtIns, type Components, type MenuItem } from "./primitives.js";
import { SkinContext, skinProps, type ClaudeTheme } from "./skin.js";
import type { VoicePick } from "./voice.js";

// What every screen shares: the transport to the host, the store of chats,
// and the app's say over how things look and what clicks do (`ui`).

/** Where a chat is drawn: the panel or drawer, a page or tab of its own, or that popped out into a window of its own. */
export type Where = "panel" | "tab" | "window" | "desk";

/** Something the person can tag with @ in the box (Benhäus: an app, a Todoist task). Picked, `@name` (or `@tag`) goes in the message; the host's `augment` reads it there. */
export interface Mention {
  id: string;
  name: string;
  /** What it is, at the row's end: "App". */
  kind?: string;
  /** A line under its name. */
  sub?: string;
  icon?: ReactNode;
  /** What it's found by, strongest first, when not its name then its id: a Todoist task's code, then its title. A match on an earlier word always ranks above one on a later word. */
  words?: string[];
  /** What a pick puts after the @, when not its name: a task's code. */
  tag?: string;
  /** Offered only once something's typed after the @: there are too many to list (Todoist's tasks). */
  typed?: boolean;
}

export interface ClaudeUi {
  /** The app's own Button, Tooltip, Menu, SegmentedControl and SearchField, with the built-ins' props. */
  components: Partial<Components>;
  /** A short message: copied, saved, what went wrong. Default: the provider's own toast. */
  toast(message: string): void;
  /** A link in a reply. Default: a new browser tab. */
  openLink(href: string): void;
  /** A file path in a reply's code (D:\x\y.ts:12): given this, the path is a button that calls it. */
  openPath?(file: string, line?: number): void;
  /** A path in a reply, Ctrl-clicked (or middle-clicked): show it where files live (Explorer, Finder). Given this, bare paths in a reply are buttons too. */
  openFolder?(path: string): void;
  copy(text: string): Promise<void>;
  /** Replies shown as Claude wrote them, their markdown (and html blocks) not drawn; a reply's </> button flips just that one. */
  plainText?: boolean;
  /** A touch screen: Enter is a new line, the mode is one chip, nothing grabs focus. */
  phone: boolean;
  /** Claude Code isn't signed in: given this, the chat offers Sign in. */
  signIn?(): Promise<unknown>;
  /** A chat's mode or model was picked. Default: that chat's (configure), which new chats then take. */
  setMode?(chat: ChatState, mode: ClaudeMode, where: Where): void;
  setModel?(chat: ChatState, model: string, where: Where): void;
  /** The ⋯ menu: given the package's items, the ones to show. */
  menu?(items: MenuItem[], chat: ChatState, where: Where): MenuItem[];
  /** One of the app's own menu items was picked. */
  onMenu?(item: MenuItem, chat: ChatState, where: Where): void;
  /** Buttons of the app's in a chat's header, before ⋯. */
  headerActions?(chat: ChatState, where: Where): ReactNode;
  /** A tool row drawn the app's way (Benhäus draws its load_context as a card); undefined draws the usual row. */
  toolRow?(item: Extract<ChatItem, { kind: "tool" }>): ReactNode;
  /** A thin column of the app's at a chat's right edge, beside the conversation (Benhäus: the apps whose context it has loaded). Nothing, and the conversation has the width. */
  rail?(chat: ChatState, where: Where): ReactNode;
  /** Small icons on a background job's row for where it works (its `paths`: Benhäus draws the apps and packages they're in). Nothing, and the row has none. */
  jobIcons?(job: ChatJob, chat: ChatState): ReactNode;
  /** Voice mode's look for a background job: its colour (its dot around the orb, and the smoke's streaks while it runs) and an icon shown frosted inside the orb (Benhäus: the app it works in). Nothing, and the kit picks a colour. */
  jobLook?(job: ChatJob, chat: ChatState): { color?: string; icon?: ReactNode } | undefined;
  /** Voice mode's card under the orb for something Claude did, the app's way (Benhäus: context it loaded). Nothing leaves the kit's: images, files changed. */
  glance?(item: Extract<ChatItem, { kind: "tool" }>): { label: string; sub?: string; icon?: ReactNode } | undefined;
  /** What @ in the box offers to tag, read as the menu opens. Given this, @ opens it and tagged names stand out in sent messages. */
  mentions?(): Mention[];
  /** The browser's voice that reads replies aloud (one of speechSynthesis.getVoices()' names) and how fast (1 is normal). Left out: a natural one in the page's language, a touch quick. */
  voice?: VoicePick;
  /** false: no mic in the box, even with a host that transcribes. */
  mic?: boolean;
  /** A path as the app shows paths. */
  showPath(path: string): string;
  relTime(iso: string): string;
  /** An error as a sentence. */
  errorText(e: unknown): string;
  /** The header's name: "Claude". */
  title: string;
  /** Said under the empty chat's first line, after where it works. */
  emptyNote?: string;
  /** The empty chat's first line, for a chat about nothing in particular: "Ask anything, or ask for code." */
  headline?: string;
  /** The message box's placeholder, likewise: "Ask, or ask for code…" */
  placeholder?: string;
  /** Where Past chats come from, for its caption: "on this machine". */
  machine: string;
  /** Where menus, the lightbox and toasts go: document.body (the element passes its shadow root's). */
  portal(): HTMLElement;
}

interface Ctx {
  transport: ClaudeTransport;
  store: ClaudeStore;
  ui: ClaudeUi & { c: Components };
}

const ClaudeContext = createContext<Ctx | null>(null);

function useCtx(): Ctx {
  const c = useContext(ClaudeContext);
  if (!c) throw new Error("Claude's screens need a <ClaudeProvider> around them.");
  return c;
}

export const useTransport = () => useCtx().transport;
export const useUi = () => useCtx().ui;
export const useStore = () => useCtx().store;

/** Part of the chats, drawn again only when it changes (return something that keeps its identity: a chat, a string). */
export function useClaude<T>(pick: (s: ClaudeSnapshot) => T): T {
  const store = useCtx().store;
  return useSyncExternalStore(store.subscribe, () => pick(store.getState()), () => pick(store.getState()));
}

/* ---------------------------------------------------------------- toasts */

type Toast = { id: number; text: string };
const toastSubs = new Set<(t: Toast[]) => void>();
let toasts: Toast[] = [];
let toastSeq = 0;

/** The provider's own toast, for apps that don't pass `ui.toast`. */
export function claudeToast(text: string) {
  const t = { id: ++toastSeq, text };
  toasts = [...toasts, t].slice(-3);
  toastSubs.forEach((cb) => cb(toasts));
  setTimeout(() => {
    toasts = toasts.filter((x) => x !== t);
    toastSubs.forEach((cb) => cb(toasts));
  }, 3200);
}

function Toasts({ portal, skin }: { portal: () => HTMLElement; skin?: ClaudeTheme }) {
  const [list, setList] = useState<Toast[]>(toasts);
  useEffect(() => {
    toastSubs.add(setList);
    return () => void toastSubs.delete(setList);
  }, []);
  if (!list.length) return null;
  return createPortal(
    <div {...skinProps(skin, "ck-root ck-toasts")} role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className="ck-toast">
          {t.text}
        </div>
      ))}
    </div>,
    portal(),
  );
}

/* -------------------------------------------------------------- provider */

const errorText = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e ?? "Something went wrong.");
  // Electron wraps a main-process error: "Error invoking remote method 'x': Error: the words".
  return m.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
};

const defaults: Omit<ClaudeUi, "components"> = {
  toast: claudeToast,
  openLink: (href) => void window.open(href, "_blank", "noopener,noreferrer"),
  copy: (text) => navigator.clipboard.writeText(text),
  phone: false,
  showPath,
  relTime: (iso) => relTime(iso),
  errorText,
  title: "Claude",
  machine: "on this machine",
  portal: () => document.body,
};

/**
 * Claude's screens, on a transport: the Electron bridge (window.claude from
 * claudeBridge), httpTransport("/claude"), or Benhäus's window.benhaus.chat.
 * `store` is for an app that keeps the chats in its own store already.
 */
/** `theme`: the app's skin (skin.tsx), worn by every root the kit draws. Keep it stable (a module constant or useMemo). */
export function ClaudeProvider({ transport, store, ui, theme, children }: { transport: ClaudeTransport; store?: ClaudeStore; ui?: Partial<ClaudeUi>; theme?: ClaudeTheme; children: ReactNode }) {
  const own = useMemo(() => store ?? createClaudeStore(transport), [transport, store]);
  const merged = useMemo(() => {
    const u = { ...defaults, ...ui, components: ui?.components ?? {} } as ClaudeUi;
    return { ...u, c: { ...builtIns, ...u.components } };
  }, [ui]);
  const value = useMemo(() => ({ transport, store: own, ui: merged }), [transport, own, merged]);
  return (
    <ClaudeContext.Provider value={value}>
      <SkinContext.Provider value={theme}>
        {children}
        {!ui?.toast && <Toasts portal={merged.portal} skin={theme} />}
      </SkinContext.Provider>
    </ClaudeContext.Provider>
  );
}
