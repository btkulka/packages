import { useEffect, useSyncExternalStore } from "react";
import type { ScreenContext, SentContext } from "../types.js";

// What's on the page, offered to go with the person's messages: the app says
// so with useClaudeContext (or setClaudeContext, or the element's
// setContext), and the composer shows each as a chip. A chip goes with the
// next message, then waits until what it says changes (Claude has it
// already); the person can leave one out, or send it again.

let items: ScreenContext[] = [];
const subs = new Set<() => void>();
const changed = () => subs.forEach((cb) => cb());

/** Puts a part of the page's context on the chips (one with its id is replaced). Returns its removal, which leaves a newer one with the same id be. */
export function setClaudeContext(item: ScreenContext): () => void {
  const it = { ...item };
  items = [...items.filter((x) => x.id !== it.id), it];
  changed();
  return () => {
    if (!items.includes(it)) return;
    items = items.filter((x) => x !== it);
    changed();
  };
}

/** Takes a part off the chips, or all of them. */
export function clearClaudeContext(id?: string) {
  const next = id === undefined ? [] : items.filter((x) => x.id !== id);
  if (next.length === items.length) return;
  items = next;
  changed();
}

/** The page's context, every part, as the chips show it. */
export function useScreenContext(): ScreenContext[] {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => items,
    () => items,
  );
}

/**
 * A part of the page's context while the component that says it is up: what Claude should know about what's
 * on screen ("Release: Night Drive", and its details). Nothing (undefined, null) takes it off.
 */
export function useClaudeContext(item: ScreenContext | null | undefined) {
  const { id, label, text, always } = item ?? {};
  useEffect(() => (id && label && text?.trim() ? setClaudeContext({ id, label, text, always }) : undefined), [id, label, text, always]);
}

/* ----------------------------------------------------- per chat: sent, left out */

// What each chat's last message took along (by id, its words then), and what the person left out (until it changes).
const sentIn = new Map<string, Map<string, string>>();
const leftOutIn = new Map<string, Map<string, string>>();
const chipSubs = new Set<() => void>();
let chipSeq = 0;
const chipsChanged = () => {
  chipSeq++;
  chipSubs.forEach((cb) => cb());
};

export type ChipState = "going" | "sent" | "left";

/** Whether a part goes with this chat's next message: it does unless Claude has it as it is now, or it was left out. */
export function chipState(chat: string, item: ScreenContext): ChipState {
  if (leftOutIn.get(chat)?.get(item.id) === item.text) return "left";
  if (!item.always && sentIn.get(chat)?.get(item.id) === item.text) return "sent";
  return "going";
}

/** A chip pressed: one going is left out; one left out or already sent goes with the next message. */
export function toggleChip(chat: string, item: ScreenContext) {
  const state = chipState(chat, item);
  if (state === "going") {
    const m = leftOutIn.get(chat) ?? new Map<string, string>();
    m.set(item.id, item.text);
    leftOutIn.set(chat, m);
  } else {
    leftOutIn.get(chat)?.delete(item.id);
    if (state === "sent") sentIn.get(chat)?.delete(item.id);
  }
  chipsChanged();
}

/** What goes with a message in this chat now. */
export const goingWith = (chat: string, list: ScreenContext[]): ScreenContext[] => list.filter((x) => chipState(chat, x) === "going");

/** A message went with these parts: each waits now until it changes. */
export function markSent(chat: string, sent: ScreenContext[]) {
  if (!sent.length) return;
  const m = sentIn.get(chat) ?? new Map<string, string>();
  for (const x of sent) if (!x.always) m.set(x.id, x.text);
  sentIn.set(chat, m);
  chipsChanged();
}

/** Redraws when a chip's state changes. */
export function useChipStates(): number {
  return useSyncExternalStore(
    (cb) => {
      chipSubs.add(cb);
      return () => void chipSubs.delete(cb);
    },
    () => chipSeq,
    () => chipSeq,
  );
}

/** A closed chat's sent and left-out marks go with it. */
export function forgetChips(open: string[]) {
  const keep = new Set(open);
  for (const id of [...sentIn.keys()]) if (!keep.has(id)) sentIn.delete(id);
  for (const id of [...leftOutIn.keys()]) if (!keep.has(id)) leftOutIn.delete(id);
}

export const asSent = (list: ScreenContext[]): SentContext[] => list.map(({ label, text }) => ({ label, text }));
