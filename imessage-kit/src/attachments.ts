// Attachment files. Messages records each one's path with a leading `~`
// (~/Library/Messages/Attachments/ab/11/<guid>/IMG_1234.HEIC), the mime type it noted, and the
// name the file was sent under.

import { homedir } from "node:os";
import { posix } from "node:path";
import type { SqliteHandle } from "@btkulka/sqlite-store";
import { attachmentName } from "./conversations.js";

/** A path as Messages wrote it, with its `~` made the home folder. A macOS path, so `/` on any platform. */
export function expandHome(path: string, home: string = homedir()): string {
  if (path === "~") return home;
  return path.startsWith("~/") ? posix.join(home, path.slice(2)) : path;
}

export interface AttachmentFile {
  /** Where the file is, `~` expanded. It may be gone: Messages clears old attachments to save space. */
  path: string;
  /** "image/heic", or "" when Messages didn't note one. */
  mime: string;
  /** The name it was sent under. */
  name: string;
}

/**
 * The file behind an attachment id (`Message.attachments[].id`), or `undefined` when there is
 * no such attachment or Messages kept no file for it.
 *
 * Browsers can't show HEIC. On macOS `sips -s format jpeg <in> --out <out>` converts one;
 * converting and caching are the app's to do.
 */
export function attachmentFile(db: SqliteHandle, id: number, options: { home?: string } = {}): AttachmentFile | undefined {
  const row = db.prepare("SELECT filename, mime_type AS mime, transfer_name AS name FROM attachment WHERE ROWID = ?").get(id) as
    | { filename: string | null; mime: string | null; name: string | null }
    | undefined;
  if (!row?.filename) return undefined;
  return { path: expandHome(row.filename, options.home), mime: row.mime ?? "", name: attachmentName(row.name, row.filename) };
}
