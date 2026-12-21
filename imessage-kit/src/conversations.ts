// The conversation list: what Messages' sidebar shows, and what imessage-exporter writes a file for.

import { basename } from "node:path";
import type { SqliteHandle } from "@btkulka/sqlite-store";
import { chatTotals, counted, groupChats, isGroup, loadChats, loadPeople, orderDate, pick, type ChatRow, type ChatTotals } from "./chats.js";
import { decodeAttributedBody } from "./typedstream.js";

export interface Conversation {
  /** Stable for as long as its first chat exists: that chat's ROWID, as a string. */
  id: string;
  /** Every chat row in it, lowest first: a person's iMessage chat and their SMS chat are one conversation. */
  chatIds: number[];
  /** The other people's addresses as Messages has them ("+15125550101", "jane@example.com"). Never Ben's own. */
  participants: string[];
  isGroup: boolean;
  /** The group's name, else the participants' names (from `nameFor`) or addresses. */
  displayName: string;
  /** "iMessage", "SMS", "RCS": each service a chat in it uses. */
  services: string[];
  /** Messages that count: no tapbacks, no group events. */
  messageCount: number;
  /** Of those, Ben's own. */
  fromMe: number;
  /** Unix ms; 0 when it has no messages. */
  firstAt: number;
  lastAt: number;
  /** The newest message's text on one line, or what it is: "Attachment: IMG_1234.HEIC". */
  lastPreview: string;
}

export interface ListConversationsOptions {
  /**
   * A name for an address, or nothing when it isn't known. The app passes macos-contacts'
   * lookup: `(handle) => people.lookup(handle)?.name`.
   */
  nameFor?: (handle: string) => string | undefined;
  /** Also list chats nothing was ever said in. Default false, as Messages hides them. */
  includeEmpty?: boolean;
}

const PREVIEW_LENGTH = 140;
// What Messages leaves in the text where an attachment (U+FFFC) or an app's bubble (U+FFFD) goes.
const PLACEHOLDERS = /[￼�]/g;

/** A message's text for showing: placeholders out, trimmed. */
export function messageText(text: unknown, body: unknown): string {
  const raw = typeof text === "string" && text ? text : (decodeAttributedBody(body instanceof Uint8Array ? body : null) ?? "");
  return raw.replace(PLACEHOLDERS, "").trim();
}

/** The name a file was sent under, else the file's own. */
export const attachmentName = (transferName: unknown, filename: unknown): string =>
  (typeof transferName === "string" && transferName) || (typeof filename === "string" && filename ? basename(filename) : "") || "attachment";

function preview(db: SqliteHandle, chat: number): string {
  const date = orderDate(db, [chat]);
  const row = db
    .prepare(
      `SELECT m.ROWID AS rowid, m.text AS text, ${pick(db, "message", "attributedBody", "body", { as: "m" })} ` +
        `FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id WHERE j.chat_id = ? AND ${counted(db)} ORDER BY ${date} DESC, m.ROWID DESC LIMIT 1`,
    )
    .get(chat) as { rowid: number; text: unknown; body: unknown } | undefined;
  if (!row) return "";
  const text = messageText(row.text, row.body).replace(/\s+/g, " ");
  if (text) return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH - 1).trimEnd()}…` : text;
  const files = db
    .prepare("SELECT a.transfer_name AS name, a.filename AS filename FROM message_attachment_join j JOIN attachment a ON a.ROWID = j.attachment_id WHERE j.message_id = ? ORDER BY a.ROWID")
    .all(row.rowid) as { name: unknown; filename: unknown }[];
  if (files.length === 1) return `Attachment: ${attachmentName(files[0].name, files[0].filename)}`;
  return files.length ? `${files.length} attachments` : "";
}

/**
 * Every conversation, the most recent first. Chats with the same people in them are merged the
 * way imessage-exporter merges them (see `groupChats`), so each conversation here is one file of
 * an export, and a person's iMessage and SMS history read as one thread.
 *
 * One pass over every message to count them: about a second on a large database, so a page
 * keeps the answer rather than asking on every keystroke.
 */
export function listConversations(db: SqliteHandle, options: ListConversationsOptions = {}): Conversation[] {
  const people = loadPeople(db);
  const chats = loadChats(db, people);
  const groups = groupChats(db, chats);
  const totals = chatTotals(db);

  const members = new Map<number, ChatRow[]>();
  for (const [id, root] of groups) members.set(root, [...(members.get(root) ?? []), chats.get(id) as ChatRow]);

  const nameOf = (person: number): string => {
    for (const address of people.addresses(person)) {
      const name = options.nameFor?.(address);
      if (name) return name;
    }
    return people.address(person);
  };

  const conversations: Conversation[] = [];
  for (const [root, rows] of members) {
    const sum: ChatTotals = { messages: 0, fromMe: 0, firstAt: 0, lastAt: 0 };
    let newest: number | undefined;
    for (const chat of rows) {
      const t = totals.get(chat.rowid);
      if (!t) continue;
      sum.messages += t.messages;
      sum.fromMe += t.fromMe;
      if (t.firstAt && (!sum.firstAt || t.firstAt < sum.firstAt)) sum.firstAt = t.firstAt;
      if (t.lastAt >= sum.lastAt) {
        sum.lastAt = t.lastAt;
        newest = chat.rowid;
      }
    }
    if (!sum.messages && !options.includeEmpty) continue;

    const persons = [...new Set(rows.flatMap((chat) => chat.people))];
    const name = rows.find((chat) => chat.name)?.name;
    conversations.push({
      id: String(root),
      chatIds: rows.map((chat) => chat.rowid),
      participants: persons.map((p) => people.address(p)).filter(Boolean),
      isGroup: rows.some(isGroup),
      // A chat with nobody in it (the row survived its handles) still has the address it was opened for.
      displayName: name || persons.map(nameOf).filter(Boolean).join(", ") || rows[0].identifier,
      services: [...new Set(rows.map((chat) => chat.service).filter(Boolean))],
      messageCount: sum.messages,
      fromMe: sum.fromMe,
      firstAt: sum.firstAt,
      lastAt: sum.lastAt,
      lastPreview: newest === undefined ? "" : preview(db, newest),
    });
  }
  return conversations.sort((a, b) => b.lastAt - a.lastAt || Number(a.id) - Number(b.id));
}
