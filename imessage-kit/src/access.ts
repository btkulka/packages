// Getting at chat.db.
//
// Messages keeps everything in ~/Library/Messages/chat.db, in WAL mode, and keeps writing to it.
// The folder is behind macOS's privacy controls: the app that started this process needs Full
// Disk Access (macos-contacts has the helpers and the notes). Here the file is only ever opened
// read-only.

import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { FULL_DISK_ACCESS_URL, accessHint, isPermissionError, responsibleApp } from "@btkulka/macos-contacts";
import { openDatabase, type SqliteDriver, type SqliteHandle } from "@btkulka/sqlite-store";

/** `~/Library/Messages`: chat.db, and the Attachments and StickerCache folders its paths point into. */
export const messagesRoot = (home: string = homedir()): string => join(home, "Library", "Messages");

/** `~/Library/Messages/chat.db`. */
export const chatDbPath = (home: string = homedir()): string => join(messagesRoot(home), "chat.db");

/**
 * Open chat.db (or a copy, a slice, a fixture) read-only with the driver the app hands in.
 * Throws what the file system says when the file can't be read, so a refusal by macOS arrives
 * as EPERM (`isPermissionError`) and not as SQLite's "unable to open database file".
 */
export function openChatDb<D extends SqliteHandle>(driver: SqliteDriver<D>, path: string = chatDbPath()): D {
  accessSync(path, constants.R_OK);
  return openDatabase(driver, path, { readOnly: true, synchronous: false });
}

export interface AccessProbe {
  /** The database opened and answered a query. */
  ok: boolean;
  /** The file that was tried. */
  path: string;
  /** Why not, in words for a banner. */
  error?: string;
  /** The reason is macOS refusing access: `app` needs Full Disk Access. */
  denied?: boolean;
  /** The app that holds (or needs) the grant, when it can be told: "Benhäus", "Terminal". */
  app?: string;
  /** Opens System Settings › Privacy & Security › Full Disk Access. */
  settingsUrl: string;
}

/**
 * Whether Messages' database can be read from this process, for a page's setup banner. Never
 * throws. Off macOS, with the default path, the answer is no with the reason.
 */
export function probeAccess(driver: SqliteDriver, path?: string): AccessProbe {
  const app = responsibleApp();
  const base = { path: path ?? chatDbPath(), ...(app ? { app } : {}), settingsUrl: FULL_DISK_ACCESS_URL };
  if (path === undefined && process.platform !== "darwin") {
    return { ...base, ok: false, error: `Messages keeps its database on a Mac; this is ${process.platform}.` };
  }
  let db: SqliteHandle | undefined;
  try {
    db = openChatDb(driver, base.path);
    db.prepare("SELECT 1 FROM message LIMIT 1").get();
    return { ...base, ok: true };
  } catch (e) {
    const denied = isPermissionError(e);
    const error = denied ? accessHint("Messages") : e instanceof Error ? e.message : String(e);
    return { ...base, ok: false, error, ...(denied ? { denied } : {}) };
  } finally {
    try {
      db?.close();
    } catch {
      // nothing to do about a handle that won't close
    }
  }
}
