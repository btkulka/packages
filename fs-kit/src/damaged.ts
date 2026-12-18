// A file that's there but won't parse is moved aside and reported, never read as empty: the next write would keep
// only what it added (in Benhäus, every Google sign-in gone with one cut-off secrets.json).

import { copyFileSync, statSync } from "node:fs";
import { renameRetry } from "./atomic.js";
import { forgetText } from "./cache.js";

/** A file that was there but wouldn't parse: where it was, where it went (absent when it couldn't be kept), and why. */
export interface DamagedFile {
  path: string;
  movedTo?: string;
  error: string;
  at: string;
}

const listeners = new Set<(d: DamagedFile) => void>();
/** Found before anyone listened (a read at startup): handed to the first listener. */
const unheard: DamagedFile[] = [];

let warn: (message: string) => void = (m) => console.warn(m);

/** Where fs-kit's own log lines go (a damaged file, a listener that threw). Default console.warn. */
export function setFsKitLogger(fn: (message: string) => void): void {
  warn = fn;
}

/** A listener's own failure stays in the log; it never reaches the read that found the damage. */
function tell(fn: (d: DamagedFile) => void, d: DamagedFile) {
  queueMicrotask(() => {
    try {
      fn(d);
    } catch (e) {
      warn(`[fs-kit] couldn't report ${d.path}: ${(e as Error).message}`);
    }
  });
}

/** Hear about damaged files (a notice, a toast). Anything found before the first listener goes to it. Returns the unsubscribe. */
export function onDamagedFile(fn: (d: DamagedFile) => void): () => void {
  listeners.add(fn);
  for (const d of unheard.splice(0)) tell(fn, d);
  return () => {
    listeners.delete(fn);
  };
}

/** Says a file was damaged: in the log, and to the listeners once the read that found it has finished (a microtask later). */
export function reportDamaged(d: DamagedFile): void {
  warn(`[fs-kit] ${d.path} was damaged (${d.error}); ${d.movedTo ? `kept as ${d.movedTo}` : "left where it was"}.`);
  if (!listeners.size) unheard.push(d);
  for (const fn of listeners) tell(fn, d);
}

/** Damaged files that could only be copied aside, so the same damage isn't kept and reported again on every read. */
const copiedAside = new Map<string, { mtimeMs: number; size: number; d: DamagedFile }>();

/**
 * Moves a damaged file aside to `<name>.corrupt-<time>`, next to it, so nothing writes over what's left of it, and
 * reports it. Copies it when it can't be moved; throws when it can't be kept either way, so the caller doesn't go on
 * to overwrite it.
 */
export function setAside(path: string, error: string): DamagedFile {
  forgetText(path);
  const st = statSync(path);
  const prev = copiedAside.get(path);
  if (prev && prev.mtimeMs === st.mtimeMs && prev.size === st.size) return prev.d;
  const at = new Date().toISOString();
  const movedTo = `${path}.corrupt-${at.replace(/[:.]/g, "-")}`;
  const d: DamagedFile = { path, movedTo, error, at };
  try {
    renameRetry(path, movedTo);
    copiedAside.delete(path);
  } catch {
    try {
      copyFileSync(path, movedTo);
    } catch (e) {
      throw new Error(`${path} is damaged (${error}) and couldn't be kept aside: ${(e as Error).message}`);
    }
    copiedAside.set(path, { mtimeMs: st.mtimeMs, size: st.size, d });
  }
  reportDamaged(d);
  return d;
}
