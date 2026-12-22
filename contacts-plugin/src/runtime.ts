// The page side of a Contacts plug-in: a view drawn for one contact in Benhäus's Contacts, with its app's data there.
// connectContacts() is benhaus-plugin's connect with the input typed: the contact and the data, and save(patch), which
// Contacts lays over the app's data (shallow) and keeps; the app reads the change on its next pass. A plug-in bundled
// with buildPlugin imports this.

import { connect, type ConnectOptions, type PluginView } from "@btkulka/benhaus-plugin/runtime";
import type { ContactsPluginInput, SaveResult } from "./types.js";

export interface ContactsView<D> {
  readonly input: ContactsPluginInput<D>;
  readonly view: PluginView<ContactsPluginInput<D>>;
  /** Contacts keeps edits (false where the page only shows them). */
  readonly canSave: boolean;
  /** The contact or the app's data changed (here, in the app, on another computer). */
  onChange(cb: (input: ContactsPluginInput<D>) => void): () => void;
  /** Lays these fields over the app's data on this contact. */
  save(patch: Partial<D>): Promise<SaveResult>;
  /** Opens the app (at a path of its own: its page for this person). */
  openApp(path?: string): Promise<void>;
}

export async function connectContacts<D = Record<string, unknown>>(o: ConnectOptions = {}): Promise<ContactsView<D>> {
  const view = await connect<ContactsPluginInput<D>>(o);
  return {
    get input() {
      return view.input;
    },
    view,
    canSave: !!view.can.save,
    onChange: (cb) => view.onInput(cb),
    save: (patch) => view.save<SaveResult>(patch),
    openApp: (path) => view.open(path),
  };
}

/** "today", "yesterday", "3 days ago", "5 weeks ago", "2 years ago": a day as a view says it. */
export function daysAgo(day: string | null | undefined, today = new Date()): string {
  if (!day) return "never";
  const [y, m, d] = day.split("-").map(Number);
  const then = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const n = Math.round((now - then) / 86_400_000);
  if (n <= 0) return "today";
  if (n === 1) return "yesterday";
  if (n < 14) return `${n} days ago`;
  if (n < 60) return `${Math.round(n / 7)} weeks ago`;
  if (n < 730) return `${Math.round(n / 30.44)} months ago`;
  return `${Math.round(n / 365.25)} years ago`;
}
