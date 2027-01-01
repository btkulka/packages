// Opening a library's database read-only, with the reason when it can't be: not macOS, no library, no access.

import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { accessHint, isPermissionError } from "@btkulka/macos-contacts";
import { openDatabase, type SqliteDriver, type SqliteHandle } from "@btkulka/sqlite-store";

/** Where to read: a library, or the default one under a home folder, on a platform. */
export interface LibraryOptions {
  /** The library folder (`….photoslibrary`). Default: `photosLibraryPath(home)`. */
  library?: string;
  /** The home folder to look in. Default: this user's. */
  home?: string;
  /** Default `process.platform`. Without `library` or `home`, anything but "darwin" reads nothing. */
  platform?: NodeJS.Platform;
}

/** The library Photos opens by default: `~/Pictures/Photos Library.photoslibrary`. Another one is passed as `library`. */
export const photosLibraryPath = (home: string = homedir()): string => join(home, "Pictures", "Photos Library.photoslibrary");

/** A library's database: `<library>/database/Photos.sqlite`. */
export const photosDatabasePath = (library: string): string => join(library, "database", "Photos.sqlite");

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export type Opened<T> = { ok: true; value: T; library: string; path: string } | { ok: false; library: string; path: string; reason: string; denied?: boolean };

/** Runs `read` on the library's database, opened read-only and closed after; never throws. */
export function withLibrary<T>(driver: SqliteDriver, options: LibraryOptions, read: (db: SqliteHandle, library: string) => T): Opened<T> {
  const platform = options.platform ?? process.platform;
  if (options.library === undefined && options.home === undefined && platform !== "darwin") {
    return { ok: false, library: "", path: "", reason: `Photos is read from macOS's own library; this is ${platform}.` };
  }
  const library = options.library ?? photosLibraryPath(options.home);
  const path = photosDatabasePath(library);
  try {
    statSync(path);
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT") return { ok: false, library, path, reason: `No Photos library at ${library}.` };
  }
  let db: SqliteHandle | undefined;
  try {
    // A file macOS hides reads as missing to SQLite; asking the file system first keeps the real reason.
    accessSync(path, constants.R_OK);
    db = openDatabase(driver, path, { readOnly: true, synchronous: false });
    return { ok: true, value: read(db, library), library, path };
  } catch (e) {
    const denied = isPermissionError(e);
    return { ok: false, library, path, reason: denied ? accessHint("Photos") : message(e), ...(denied && { denied }) };
  } finally {
    try {
      db?.close();
    } catch {
      // nothing to do about a handle that won't close
    }
  }
}
