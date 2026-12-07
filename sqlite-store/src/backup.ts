import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { SqliteHandle } from "./types.js";

export interface BackupOptions {
  /** The file name before the date: `<prefix>-YYYY-MM-DD.db`. Default "backup". */
  prefix?: string;
  /** How many dated copies to keep; older ones are deleted. Default 14. */
  keep?: number;
  /** Write today's copy again even when there is one. Default false. */
  overwrite?: boolean;
  now?: Date;
}

const localDay = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * A consistent copy of the open database (`VACUUM INTO`, so the WAL is folded in and the copy opens on
 * its own) as `<dir>/<prefix>-<local date>.db`, keeping the newest `keep`. Returns the copy's path, or
 * null when today's already exists and `overwrite` is off.
 */
export function backupDatabase(db: SqliteHandle, dir: string, options: BackupOptions = {}): string | null {
  const prefix = options.prefix ?? "backup";
  const keep = Math.max(1, options.keep ?? 14);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${prefix}-${localDay(options.now ?? new Date())}.db`);
  let wrote: string | null = null;
  if (!existsSync(file) || options.overwrite) {
    // VACUUM INTO refuses a file that exists: write beside it, then swap it in.
    const tmp = `${file}.tmp`;
    rmSync(tmp, { force: true });
    db.prepare("VACUUM INTO ?").run(tmp);
    rmSync(file, { force: true });
    renameSync(tmp, file);
    wrote = file;
  }
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d{4}-\\d{2}-\\d{2}\\.db$`);
  const copies = readdirSync(dir)
    .filter((f) => pattern.test(f))
    .sort();
  for (const old of copies.slice(0, Math.max(0, copies.length - keep))) rmSync(join(dir, old), { force: true });
  return wrote;
}

export interface ScheduleBackupsOptions extends Omit<BackupOptions, "now" | "overwrite"> {
  /** How often to look; a copy is made at most once a day. Default every hour. */
  checkEveryMs?: number;
  /** Called with each copy made, and with errors (a failed copy never throws). */
  onBackup?: (path: string) => void;
  onError?: (error: unknown) => void;
}

/** A daily copy (backupDatabase) now and whenever the day turns over while the app runs. Returns a stop function. */
export function scheduleBackups(db: SqliteHandle, dir: string, options: ScheduleBackupsOptions = {}): () => void {
  const run = () => {
    try {
      const path = backupDatabase(db, dir, options);
      if (path) options.onBackup?.(path);
    } catch (e) {
      options.onError?.(e);
    }
  };
  run();
  const timer = setInterval(run, options.checkEveryMs ?? 3_600_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
