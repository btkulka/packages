// A small copy of chat.db that holds only some chats, for exporting exactly those.
//
// The source is opened read-only and read through this connection; nothing is ATTACHed, so
// Messages' own file is never open for writing. Rows cross as the driver gives them, with
// integers read as bigints: dates are nanoseconds, past what a JS number holds exactly.

import { accessSync, constants, existsSync } from "node:fs";
import { hasColumn, openDatabase, placeholders, quoteIdent, tableSql, transaction, type SqliteDriver, type SqliteHandle, type SqliteStatement } from "@btkulka/sqlite-store";

/** Tables copied whole: small, and the exporter reads them however few chats there are. */
const WHOLE = ["handle", "kvtable", "_SqliteDatabaseProperties"];

const BATCH = 500;

interface Column {
  name: string;
}

/** Both drivers can hand integers back exactly; each has its own switch for it. */
function exactIntegers(statement: SqliteStatement): SqliteStatement {
  const s = statement as SqliteStatement & { setReadBigInts?: (on: boolean) => void; safeIntegers?: (on?: boolean) => unknown };
  if (typeof s.setReadBigInts === "function") s.setReadBigInts(true);
  else if (typeof s.safeIntegers === "function") s.safeIntegers(true);
  return statement;
}

/** Copy the rows of `table` that `where` picks (over the source, with `params`), in rowid order, a batch at a time. */
function copyRows(from: SqliteHandle, to: SqliteHandle, table: string, where = "1", params: readonly unknown[] = []): number {
  if (!tableSql(from, table) || !tableSql(to, table)) return 0;
  const columns = (from.prepare("SELECT name FROM pragma_table_info(?)").all(table) as unknown as Column[]).map((c) => c.name).filter((name) => hasColumn(to, table, name));
  if (!columns.length) return 0;
  const names = columns.map(quoteIdent).join(", ");
  const t = quoteIdent(table);
  const read = exactIntegers(from.prepare(`SELECT ${t}.rowid AS "__rowid", ${names} FROM ${t} WHERE ${t}.rowid > ? AND (${where}) ORDER BY ${t}.rowid LIMIT ${BATCH}`));
  const write = to.prepare(`INSERT OR IGNORE INTO ${t} (${names}) VALUES (${placeholders(columns)})`);
  let copied = 0;
  let after: unknown = -1n;
  for (;;) {
    const rows = read.all(after, ...params) as Record<string, unknown>[];
    if (!rows.length) return copied;
    for (const row of rows) write.run(...columns.map((name) => row[name] ?? null));
    copied += rows.length;
    after = rows[rows.length - 1].__rowid;
  }
}

export interface SliceResult {
  /** The file written. */
  path: string;
  chats: number;
  messages: number;
  attachments: number;
}

/**
 * Write `dest`, a database with chat.db's whole schema and only these chats in it: their rows
 * in chat, chat_handle_join, chat_message_join, message, message_attachment_join and attachment
 * (and what Messages keeps of their recently deleted messages), with handle and the small
 * settings tables whole. Every other table is there, empty.
 *
 * Tables and indexes are recreated from the source's own statements; triggers are left out,
 * because Messages' triggers call functions only Messages defines (`after_delete_message_plugin`)
 * and would fail any write made elsewhere.
 *
 * `dest` must not exist. Throws what the file system says when the source can't be read, so a
 * refusal by macOS is an EPERM (`isPermissionError`). The caller deletes the slice when done.
 */
export function sliceChatDb(driver: SqliteDriver, src: string, dest: string, chatIds: readonly number[]): SliceResult {
  const ids = [...new Set(chatIds.map(Number))].filter(Number.isInteger);
  if (!ids.length) throw new Error("sliceChatDb: no chats to copy");
  if (existsSync(dest)) throw new Error(`sliceChatDb: ${dest} already exists`);
  accessSync(src, constants.R_OK);

  const from = openDatabase(driver, src, { readOnly: true, synchronous: false });
  let to: SqliteHandle | undefined;
  try {
    // A throwaway file: no WAL beside it for the exporter to trip on, and no fsyncs.
    to = openDatabase(driver, dest, { journalMode: "delete", synchronous: "off", foreignKeys: false });
    const out = to;
    const schema = from
      .prepare("SELECT type, sql FROM sqlite_master WHERE sql IS NOT NULL AND type IN ('table', 'index') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type DESC, name")
      .all() as { type: string; sql: string }[];
    const tables = schema.filter((s) => s.type === "table" && !/^\s*CREATE\s+VIRTUAL\s+TABLE/i.test(s.sql));
    const indexes = schema.filter((s) => s.type === "index");

    const inChats = `IN (${placeholders(ids)})`;
    const ofChats = `SELECT message_id FROM chat_message_join WHERE chat_id ${inChats}`;
    const recoverable = tableSql(from, "chat_recoverable_message_join") ? ` UNION SELECT message_id FROM chat_recoverable_message_join WHERE chat_id ${inChats}` : "";
    const messageIds = `${ofChats}${recoverable}`;
    const messageParams = recoverable ? [...ids, ...ids] : ids;

    const counts = transaction(out, () => {
      for (const table of tables) out.exec(table.sql);
      for (const table of WHOLE) copyRows(from, out, table);
      const chats = copyRows(from, out, "chat", `ROWID ${inChats}`, ids);
      copyRows(from, out, "chat_handle_join", `chat_id ${inChats}`, ids);
      copyRows(from, out, "chat_message_join", `chat_id ${inChats}`, ids);
      copyRows(from, out, "chat_recoverable_message_join", `chat_id ${inChats}`, ids);
      if (hasColumn(from, "recoverable_message_part", "chat_id")) copyRows(from, out, "recoverable_message_part", `chat_id ${inChats}`, ids);
      if (hasColumn(from, "chat_lookup", "chat")) copyRows(from, out, "chat_lookup", `chat ${inChats}`, ids);
      const messages = copyRows(from, out, "message", `ROWID IN (${messageIds})`, messageParams);
      copyRows(from, out, "message_attachment_join", `message_id IN (${messageIds})`, messageParams);
      const attachments = copyRows(from, out, "attachment", `ROWID IN (SELECT attachment_id FROM message_attachment_join WHERE message_id IN (${messageIds}))`, messageParams);
      // After the rows: an index is cheaper to build once than to keep up.
      for (const index of indexes) out.exec(index.sql);
      return { chats, messages, attachments };
    });
    return { path: dest, ...counts };
  } finally {
    for (const db of [from, to]) {
      try {
        db?.close();
      } catch {
        // nothing to do about a handle that won't close
      }
    }
  }
}
