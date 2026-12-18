// Atomic writes: a temp file beside the target, flushed to disk, then renamed over it, so a crash or a full disk
// leaves the old file or the new one, never half of either. Windows refuses a rename for a moment while something
// else has the file open (antivirus, the search indexer, Syncthing), so the rename is tried again for a while.

import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** The error codes Windows gives for a file something else holds open just now. */
export const BUSY_CODES: ReadonlySet<string> = new Set(["EPERM", "EBUSY", "EACCES"]);

/** True for an error Windows gives while another program holds the file for a moment. */
export const isBusy = (e: unknown): boolean => BUSY_CODES.has((e as NodeJS.ErrnoException | undefined)?.code ?? "");

/** A short synchronous wait (no busy loop), for retrying a rename or a read. */
export const pauseSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
};

export interface RenameRetryOptions {
  /** How long to keep trying while the file is busy. Default 2 000 ms. */
  timeoutMs?: number;
  /** Stands in for fs.renameSync (tests). */
  rename?: (from: string, to: string) => void;
}

/** renameSync, tried again (10 ms doubling to 250 ms) for about two seconds while Windows says the file is busy. */
export function renameRetry(from: string, to: string, options: RenameRetryOptions = {}): void {
  const until = Date.now() + (options.timeoutMs ?? 2000);
  const rename = options.rename ?? renameSync;
  for (let wait = 10; ; wait = Math.min(wait * 2, 250)) {
    try {
      rename(from, to);
      return;
    } catch (e) {
      if (!isBusy(e) || Date.now() + wait > until) throw e;
      pauseSync(wait);
    }
  }
}

export interface WriteAtomicOptions extends RenameRetryOptions {
  /** The temp file's path. Default `.<name>.<pid>.<random>.tmp` in the same folder (a rename never crosses drives). */
  tmp?: string;
  /** Make the folder first. Default false. */
  mkdir?: boolean;
  /** The new file's mode (POSIX permissions), e.g. 0o600 for a secrets file. */
  mode?: number;
}

/** The temp name writeAtomic uses by default. */
export const tempPathFor = (path: string): string => join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);

/**
 * Writes `data` to a temp file in the same folder, flushes it to disk and renames it over `path`. The temp file
 * goes again when anything fails, and the error is thrown. The third argument may be the temp path itself, the
 * way Benhäus's fileCache.ts took it.
 */
export function writeAtomic(path: string, data: string | Uint8Array, options: WriteAtomicOptions | string = {}): void {
  const o: WriteAtomicOptions = typeof options === "string" ? { tmp: options } : options;
  if (o.mkdir) mkdirSync(dirname(path), { recursive: true });
  const tmp = o.tmp ?? tempPathFor(path);
  try {
    const fd = openSync(tmp, "w", o.mode);
    try {
      if (typeof data === "string") writeFileSync(fd, data, "utf8");
      else writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameRetry(tmp, path, o);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}
