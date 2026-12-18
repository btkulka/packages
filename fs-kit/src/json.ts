// JSON files on top of the cache, the atomic write and the damage handling.

import { isBusy, pauseSync, type WriteAtomicOptions } from "./atomic.js";
import { readText, writeText } from "./cache.js";
import { setAside } from "./damaged.js";

/**
 * A JSON file's value; `fallback` (default undefined) when there's no such file. One that's there but won't parse
 * (cut off by a crash or a full disk, or empty) is set aside and reported, then reads as missing. A busy file is
 * read again for up to a second; any other failure to read it (a lock, a permission) throws, so a change made on
 * top of the read can't wipe the file.
 */
export function readJsonFile<T>(path: string): T | undefined;
export function readJsonFile<T>(path: string, fallback: T): T;
export function readJsonFile<T>(path: string, fallback?: T): T | undefined {
  let text: string | undefined;
  const until = Date.now() + 1000;
  for (let wait = 10; text === undefined; wait = Math.min(wait * 2, 250)) {
    try {
      text = readText(path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback;
      if (!isBusy(e) || Date.now() + wait > until) throw e;
      pauseSync(wait);
    }
  }
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    setAside(path, (e as Error).message);
    return fallback;
  }
}

export interface WriteJsonOptions extends WriteAtomicOptions {
  /** JSON.stringify's indent. Default 2; 0 for one line. */
  indent?: number | string;
  /** End the file with a newline. Default false. */
  newline?: boolean;
}

/** Writes a value as JSON, atomically and through the cache. Makes the folder unless `mkdir: false`. Returns the text written. */
export function writeJsonFile(path: string, value: unknown, options: WriteJsonOptions = {}): string {
  const { indent = 2, newline = false, mkdir = true, ...rest } = options;
  const text = JSON.stringify(value, null, indent || undefined) + (newline ? "\n" : "");
  writeText(path, text, { ...rest, mkdir });
  return text;
}
