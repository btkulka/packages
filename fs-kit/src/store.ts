// A small typed JSON file as a store: read() gives the parsed value from memory unless the file changed on disk
// (its modified time, size or inode: an edit from outside, Syncthing renaming a new copy in), so reading it again
// and again costs one stat, not a parse. write() and update() go through the atomic write, and a file that won't
// parse is set aside and reported like any readJsonFile (damaged.ts), never read as empty and then overwritten.

import { statSync } from "node:fs";
import { BUSY_CODES } from "./atomic.js";
import { readJsonFile, writeJsonFile, type WriteJsonOptions } from "./json.js";

export interface JsonStoreOptions<T> extends WriteJsonOptions {
  /** What a missing or damaged file reads as. A function is called each time, so two reads never share one object. */
  fallback: T | (() => T);
  /** Shapes what was parsed (fills defaults, drops what doesn't belong) before it's cached. Default: as parsed. */
  revive?: (raw: unknown) => T;
}

export interface JsonStore<T> {
  /** Where the file is (the function given is asked each time: a folder that moves in tests moves the store). */
  path(): string;
  /**
   * The file's value. The same object comes back until the file changes, so treat it as read-only: change it
   * with update(), or copy it first.
   */
  read(): T;
  /** Replaces the file, atomically. Returns the value as a read would now give it. */
  write(value: T): T;
  /**
   * Reads, hands `fn` a copy it may change in place (or it returns a new value), and writes the result.
   * Returns what was written.
   */
  update(fn: (current: T) => T | void): T;
  /** Drops the parsed value; the next read goes to disk. */
  forget(): void;
}

interface Seen {
  path: string;
  mtimeMs: number;
  size: number;
  ino: number;
}

const seenAt = (path: string): Seen | undefined => {
  // A file Windows holds for a moment (antivirus, a rename landing) is asked again a few times before it's an error.
  for (let tries = 0; ; tries++) {
    try {
      const st = statSync(path);
      return { path, mtimeMs: st.mtimeMs, size: st.size, ino: st.ino };
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? "";
      if (code === "ENOENT") return undefined;
      if (!BUSY_CODES.has(code) || tries >= 4) throw e;
    }
  }
};

const same = (a: Seen, b: Seen) => a.path === b.path && a.mtimeMs === b.mtimeMs && a.size === b.size && a.ino === b.ino;

/** A JSON file as a typed store with a parsed cache. `path` may be a function, asked on every call. */
export function jsonStore<T>(path: string | (() => string), options: JsonStoreOptions<T>): JsonStore<T> {
  const { fallback, revive, ...write } = options;
  const where = typeof path === "function" ? path : () => path;
  const empty = (): T => (typeof fallback === "function" ? (fallback as () => T)() : fallback);
  const shaped = (raw: unknown): T => (revive ? revive(raw) : (raw as T));
  let hit: { seen: Seen; value: T } | undefined;

  const store: JsonStore<T> = {
    path: where,
    read() {
      const p = where();
      const seen = seenAt(p);
      if (!seen) {
        hit = undefined;
        return empty();
      }
      if (hit && same(hit.seen, seen)) return hit.value;
      const raw = readJsonFile<unknown>(p);
      // Damaged: it was set aside, so there's no file to remember. Gone between the stat and the read: the same.
      if (raw === undefined) {
        hit = undefined;
        return empty();
      }
      const value = shaped(raw);
      hit = { seen, value };
      return value;
    },
    write(value) {
      const p = where();
      const text = writeJsonFile(p, value, write);
      // What a read would parse, not the caller's object: it may go on changing that, and JSON drops what it can't hold.
      const kept = shaped(JSON.parse(text));
      const seen = seenAt(p);
      hit = seen ? { seen, value: kept } : undefined;
      return kept;
    },
    update(fn) {
      const draft = structuredClone(store.read());
      const next = fn(draft);
      return store.write(next === undefined ? draft : (next as T));
    },
    forget() {
      hit = undefined;
    },
  };
  return store;
}
