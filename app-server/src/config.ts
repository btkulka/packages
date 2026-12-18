import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fileLog, type Logger } from "./log.js";

// The settings every app-server app's server/config.ts repeats: its folder, name and Benhäus id, its port, the
// SQLite file (an env override making a scratch copy), the log beside it, daily backups, dist/, --prod and the
// version from package.json, and whether this copy syncs (data-sync) — only the real database, never a scratch.

export interface AppConfigOptions {
  /** The app's folder: a path, or a file: URL (`new URL("..", import.meta.url)` from server/config.ts). */
  root: string | URL;
  /** Shown to Ben: "Habit Tracker". */
  name: string;
  /** The tool id in Benhäus and the app's folder in the sync folder: "habit-tracker". */
  id: string;
  /** The default port (PORT overrides it). */
  port: number;
  /**
   * The env prefix for the app's own switches: "HABITS" reads HABITS_DB, HABITS_SYNC and, through `flag`,
   * HABITS_<NAME>.
   */
  envPrefix: string;
  /** The SQLite file's name under data/: "habits.db". `<prefix>_DB` overrides the whole path. */
  dbFile: string;
  /** The log's name beside the database. Default `<id>.log`. */
  logFile?: string;
  /** How many daily backups to keep (backupDir is `<data>/backups/daily`). Default 30. */
  backupKeep?: number;
  /** Default process.env (tests). */
  env?: NodeJS.ProcessEnv;
  /** Default process.argv (tests). */
  argv?: readonly string[];
}

export interface AppConfig {
  root: string;
  name: string;
  id: string;
  port: number;
  dbPath: string;
  dataDir: string;
  logPath: string;
  backupDir: string;
  backupKeep: number;
  distDir: string;
  /** `--prod` or NODE_ENV=production: serve dist/ instead of running Vite. */
  prod: boolean;
  /** package.json's version ("0.0.0" when it can't be read). */
  version: string;
  /** The database or the port was overridden: a test or scratch copy. */
  scratch: boolean;
  /** Whether this copy attaches and pushes snapshots: `<prefix>_SYNC` (1 or 0) when set, else not a scratch copy. */
  sync: boolean;
  /** `<prefix>_<name>` as a switch ("0" is off, anything else on); unset gives `fallback` (default: on unless scratch). */
  flag(name: string, fallback?: boolean): boolean;
  /** `<prefix>_<name>` as it stands, or undefined. */
  env(name: string): string | undefined;
  /** The console-plus-file log at logPath (created on first use). */
  readonly log: Logger;
}

const pathOf = (root: string | URL): string => (root instanceof URL || root.startsWith("file:") ? fileURLToPath(root) : root);

/** An app's server settings from its few facts: `export const config = defineAppConfig({ root: new URL("..", import.meta.url), … })`. */
export function defineAppConfig(o: AppConfigOptions): AppConfig {
  const env = o.env ?? process.env;
  const argv = o.argv ?? process.argv;
  const root = pathOf(o.root);
  if (!isAbsolute(root)) throw new Error(`defineAppConfig: root must be absolute, got "${root}".`);
  const own = (name: string): string | undefined => env[`${o.envPrefix}_${name}`];
  const dbPath = own("DB") ?? join(root, "data", o.dbFile);
  const dataDir = dirname(dbPath);
  const scratch = !!own("DB") || !!env.PORT;
  const sw = (v: string | undefined, fallback: boolean) => (v === undefined || v === "" ? fallback : v !== "0");
  let version = "0.0.0";
  try {
    version = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version?: string }).version ?? version;
  } catch {
    /* no package.json: tests, a bundled copy */
  }
  const logPath = join(dataDir, o.logFile ?? `${o.id}.log`);
  let logger: Logger | undefined;
  return {
    root,
    name: o.name,
    id: o.id,
    port: Number(env.PORT ?? o.port),
    dbPath,
    dataDir,
    logPath,
    backupDir: join(dataDir, "backups", "daily"),
    backupKeep: o.backupKeep ?? 30,
    distDir: join(root, "dist"),
    prod: argv.includes("--prod") || env.NODE_ENV === "production",
    version,
    scratch,
    sync: sw(own("SYNC"), !scratch),
    flag: (name, fallback = !scratch) => sw(own(name), fallback),
    env: own,
    get log() {
      return (logger ??= fileLog(logPath));
    },
  };
}
