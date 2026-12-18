// Small files read again and again (settings, a profile, secrets, UI state): kept as text and read from disk again
// only when the file's modified time, size or inode moved, so an edit from outside (a script, a hand edit, Syncthing
// renaming a new copy in) still counts.
//
// The cache is this module's own, one per process, so every caller shares it. (One per module copy: an app that
// loads this package both as ESM and as CommonJS gets two caches. Pick one.)

import { readFileSync, statSync } from "node:fs";
import { writeAtomic, type WriteAtomicOptions } from "./atomic.js";

const cache = new Map<string, { mtimeMs: number; size: number; ino: number; text: string }>();

/** A file's text, from memory unless it changed on disk. Throws like readFileSync when it's missing. */
export function readText(path: string): string {
  const st = statSync(path);
  const hit = cache.get(path);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size && hit.ino === st.ino) return hit.text;
  const text = readFileSync(path, "utf8");
  cache.set(path, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, text });
  return text;
}

/** Writes a file atomically (writeAtomic) and keeps what was written as its cached text. */
export function writeText(path: string, text: string, options: WriteAtomicOptions = {}): void {
  writeAtomic(path, text, options);
  try {
    const st = statSync(path);
    cache.set(path, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, text });
  } catch {
    cache.delete(path);
  }
}

/** Drops a file's cached text (one path), or all of it (no path). The next read goes to disk. */
export function forgetText(path?: string): void {
  if (path === undefined) cache.clear();
  else cache.delete(path);
}
