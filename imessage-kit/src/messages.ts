// A conversation's messages, a page at a time, shaped for a bubble view.

import { homedir } from "node:os";
import { hasColumn, placeholders, type SqliteHandle } from "@btkulka/sqlite-store";
import { loadPeople, orderDate, pick, visible, type People } from "./chats.js";
import { attachmentName, messageText } from "./conversations.js";
import { expandHome } from "./attachments.js";
import { dateMs } from "./dates.js";

export type TapbackKind = "loved" | "liked" | "disliked" | "laughed" | "emphasized" | "questioned" | "emoji" | "sticker";

export interface Tapback {
  kind: TapbackKind;
  /** The emoji itself, for `kind: "emoji"`. */
  emoji?: string;
  isFromMe: boolean;
  /** Who reacted, by address; `null` for Ben. */
  sender: string | null;
  /** Unix ms. */
  at: number;
}

export interface MessageAttachment {
  /** attachment.ROWID, for `attachmentFile`. */
  id: number;
  /** The name it was sent under: "IMG_1234.HEIC". */
  name: string;
  /** "image/heic", or "" when Messages didn't note one. */
  mime: string;
  /** Where the file is, `~` expanded; `null` when Messages kept no file (not downloaded, or cleared). */
  path: string | null;
}

/** What a row with no bubble says: someone renamed the group, was added, left. */
export interface MessageEvent {
  kind:
    | "renamed"
    | "added"
    | "removed"
    | "left"
    | "number-changed"
    | "photo-changed"
    | "photo-removed"
    | "background-changed"
    | "background-removed"
    | "kept-audio"
    | "shareplay"
    | "other";
  /** The group's new name, for "renamed". */
  name?: string;
  /** The person added or removed, by address. */
  who?: string;
}

export interface Message {
  rowid: number;
  guid: string;
  /** Unix ms. */
  at: number;
  isFromMe: boolean;
  /** Who sent it, by address as Messages has it ("+15125550101"); `null` for Ben. */
  sender: string | null;
  /** The text, without the placeholders Messages keeps where attachments go. "" for an attachment alone. */
  text: string;
  /** "iMessage", "SMS" or "RCS": the bubble's colour. */
  service: string;
  attachments: MessageAttachment[];
  /** Reactions standing on it now: one a person took back, or replaced, is gone. */
  tapbacks: Tapback[];
  /** It answers another message inline. */
  isReply: boolean;
  /** The guid of the message the thread hangs from, when it is a reply. */
  threadOriginator: string | null;
  edited: boolean;
  /** Unsent after sending, wholly or in part; a wholly unsent one has no text left. */
  unsent: boolean;
  /** Set for rows that aren't bubbles: group renames, people added or leaving. */
  event?: MessageEvent;
}

export interface MessagesOptions {
  /** The guid of the oldest message already shown: the page is what came before it. */
  before?: string;
  /** How many. Default 50. */
  limit?: number;
  /** The home folder attachment paths are expanded against. Default: this user's. */
  home?: string;
}

interface Row {
  rowid: number;
  guid: string;
  /** The raw date as text: nanoseconds don't fit a number exactly, and the order must be exact. */
  date: string | null;
  at: number | null;
  mine: number | null;
  handle: number | null;
  text: unknown;
  body: unknown;
  service: string | null;
  item: number | null;
  action: number | null;
  other: number | null;
  title: string | null;
  thread: string | null;
  edited: number | null;
  unsent: number | null;
}

const TAPBACKS: Readonly<Record<number, TapbackKind>> = { 0: "loved", 1: "liked", 2: "disliked", 3: "laughed", 4: "emphasized", 5: "questioned", 6: "emoji", 7: "sticker" };

/** The guid a tapback points at: `p:<part>/<guid>` for a part of a message, `bp:<guid>` for a bubble. */
export function tapbackTarget(associated: string | null | undefined): string | null {
  if (!associated) return null;
  const slash = associated.indexOf("/");
  if (associated.startsWith("p:") && slash > 0) return associated.slice(slash + 1);
  if (associated.startsWith("bp:")) return associated.slice(3);
  return associated;
}

function eventOf(row: Row, people: People): MessageEvent | undefined {
  const item = row.item ?? 0;
  if (item === 0) return undefined;
  const who = row.other ? people.address(row.other) : "";
  const action = row.action ?? 0;
  if (item === 1 && who) {
    if (action === 0) return { kind: row.handle === row.other ? "number-changed" : "added", who };
    if (action === 1) return { kind: "removed", who };
  }
  if (item === 2 && row.title) return { kind: "renamed", name: row.title };
  if (item === 3) {
    const kinds: Record<number, MessageEvent["kind"]> = { 0: "left", 1: "photo-changed", 2: "photo-removed", 4: "background-changed", 6: "background-removed" };
    if (kinds[action]) return { kind: kinds[action] };
  }
  if (item === 5) return { kind: "kept-audio" };
  if (item === 6) return { kind: "shareplay" };
  return { kind: "other" };
}

const newestFirst = (a: Row, b: Row): number => {
  const [x, y] = [BigInt(a.date ?? 0), BigInt(b.date ?? 0)];
  return x === y ? b.rowid - a.rowid : x < y ? 1 : -1;
};

/**
 * The newest `limit` messages of a conversation (all of its `chatIds`), newest first; with
 * `before`, the page that precedes that message. Tapbacks are folded onto the message they
 * react to instead of being rows of their own.
 *
 * ```ts
 * const page = messages(db, conversation.chatIds, { limit: 50 });
 * const older = messages(db, conversation.chatIds, { limit: 50, before: page.at(-1)?.guid });
 * ```
 */
export function messages(db: SqliteHandle, chatIds: readonly number[], options: MessagesOptions = {}): Message[] {
  const limit = Math.max(1, Math.floor(options.limit ?? 50));
  if (!chatIds.length) return [];
  const m = (column: string, alias: string, fallback?: string) => pick(db, "message", column, alias, { as: "m", ...(fallback ? { fallback } : {}) });
  const date = orderDate(db, chatIds);
  const select =
    `SELECT m.ROWID AS rowid, m.guid AS guid, CAST(m.date AS TEXT) AS date, ${dateMs("m.date")} AS at, m.is_from_me AS mine, m.handle_id AS handle, ` +
    `m.text AS text, ${m("attributedBody", "body")}, m.service AS service, ${m("item_type", "item")}, ${m("group_action_type", "action")}, ` +
    `${m("other_handle", "other")}, ${m("group_title", "title")}, ${m("thread_originator_guid", "thread")}, ` +
    `${hasColumn(db, "message", "date_edited") ? "m.date_edited != 0" : "0"} AS edited, ${hasColumn(db, "message", "date_retracted") ? "m.date_retracted != 0" : "0"} AS unsent ` +
    `FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id WHERE j.chat_id = ? AND ${visible(db)}`;
  // Each chat is read newest first off its own index and the pages merged here; one query over
  // several chats would sort every message in them to find fifty.
  const cursor = options.before === undefined ? "" : ` AND (${date}, m.ROWID) < (SELECT date, ROWID FROM message WHERE guid = ?)`;
  const page = db.prepare(`${select}${cursor} ORDER BY ${date} DESC, m.ROWID DESC LIMIT ?`);
  const seen = new Set<number>();
  const rows: Row[] = [];
  for (const chat of chatIds) {
    const params = options.before === undefined ? [chat, limit] : [chat, options.before, limit];
    for (const row of page.all(...params) as Row[]) {
      if (seen.has(row.rowid)) continue;
      seen.add(row.rowid);
      rows.push(row);
    }
  }
  rows.sort(newestFirst);
  rows.length = Math.min(rows.length, limit);
  if (!rows.length) return [];

  const people = loadPeople(db);
  const ids = rows.map((r) => r.rowid);
  const home = options.home ?? homedir();

  const attachments = new Map<number, MessageAttachment[]>();
  const files = db
    .prepare(
      `SELECT j.message_id AS message, a.ROWID AS id, a.filename AS filename, a.mime_type AS mime, a.transfer_name AS name ` +
        `FROM message_attachment_join j JOIN attachment a ON a.ROWID = j.attachment_id WHERE j.message_id IN (${placeholders(ids)}) ORDER BY j.message_id, a.ROWID`,
    )
    .all(...ids) as { message: number; id: number; filename: string | null; mime: string | null; name: string | null }[];
  for (const file of files) {
    const list = attachments.get(file.message) ?? [];
    list.push({ id: file.id, name: attachmentName(file.name, file.filename), mime: file.mime ?? "", path: file.filename ? expandHome(file.filename, home) : null });
    attachments.set(file.message, list);
  }

  // A tapback is a message of its own, sent after the one it reacts to: read those from the
  // page's oldest message on, oldest first, and replay them.
  const tapbacks = new Map<string, Tapback[]>();
  if (hasColumn(db, "message", "associated_message_type")) {
    const guids = new Set(rows.map((r) => r.guid));
    const oldest = rows[rows.length - 1].rowid;
    const reactions = db
      .prepare(
        `SELECT m.associated_message_guid AS target, m.associated_message_type AS type, ${m("associated_message_emoji", "emoji")}, m.is_from_me AS mine, m.handle_id AS handle, ${dateMs("m.date")} AS at ` +
          `FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id ` +
          `WHERE j.chat_id IN (${placeholders(chatIds)}) AND ${date} >= (SELECT date FROM message WHERE ROWID = ?) AND m.associated_message_type BETWEEN 1000 AND 3999 ORDER BY m.date, m.ROWID`,
      )
      .all(...chatIds, oldest) as { target: string | null; type: number; emoji: string | null; mine: number | null; handle: number | null; at: number | null }[];
    for (const r of reactions) {
      const target = tapbackTarget(r.target);
      // A sticker placed on a message is 1000; 2000 to 2007 add a tapback and 3000 to 3007 take that one back.
      const kind = r.type === 1000 ? "sticker" : TAPBACKS[r.type % 1000];
      if (!target || !guids.has(target) || !kind) continue;
      const mine = r.mine === 1;
      const sender = mine ? null : people.address(r.handle ?? 0) || null;
      // One tapback a person per message: a new one replaces theirs, and a removal clears it.
      // Stickers are apart from that: a person can place several, beside a tapback.
      const sticker = kind === "sticker";
      const removal = r.type >= 3000;
      const standing = (tapbacks.get(target) ?? []).filter((t) => !(t.isFromMe === mine && t.sender === sender && (t.kind === "sticker") === sticker && (removal || !sticker)));
      if (!removal) standing.push({ kind, ...(kind === "emoji" && r.emoji ? { emoji: r.emoji } : {}), isFromMe: mine, sender, at: Number(r.at ?? 0) });
      tapbacks.set(target, standing);
    }
  }

  return rows.map((row) => {
    const mine = row.mine === 1;
    const event = eventOf(row, people);
    return {
      rowid: row.rowid,
      guid: row.guid,
      at: Number(row.at ?? 0),
      isFromMe: mine,
      sender: mine ? null : people.address(row.handle ?? 0) || null,
      text: messageText(row.text, row.body),
      service: row.service ?? "",
      attachments: attachments.get(row.rowid) ?? [],
      tapbacks: tapbacks.get(row.guid) ?? [],
      isReply: Boolean(row.thread),
      threadOriginator: row.thread || null,
      edited: Boolean(row.edited),
      unsent: Boolean(row.unsent),
      ...(event ? { event } : {}),
    };
  });
}
