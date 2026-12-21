// Chats, handles and who is in which, as the other modules need them: handles grouped into
// people, chats grouped into conversations, and each chat's message totals.
//
// The grouping follows imessage-exporter 5.0.1 (imessage-database's HandleGroups and
// ChatToHandle::dedupe), so a conversation here is a file there.

import { hasColumn, placeholders, tableSql, type SqliteHandle } from "@btkulka/sqlite-store";
import { dateMs } from "./dates.js";

/**
 * `column AS alias` when the table has it, else `fallback AS alias`: chat.db gained columns over
 * the years. `as` is the table's name in the query ("m" for message).
 */
export const pick = (db: SqliteHandle, table: string, column: string, alias: string, { as = "", fallback = "NULL" }: { as?: string; fallback?: string } = {}): string =>
  `${hasColumn(db, table, column) ? `${as ? `${as}.` : ""}${column}` : fallback} AS ${alias}`;

/** A message that counts as one: not a tapback or a sticker placed on another message, not a group event. */
export function counted(db: SqliteHandle): string {
  const parts: string[] = [];
  if (hasColumn(db, "message", "associated_message_type")) parts.push("COALESCE(m.associated_message_type, 0) = 0");
  if (hasColumn(db, "message", "item_type")) parts.push("COALESCE(m.item_type, 0) = 0");
  return parts.join(" AND ") || "1";
}

/** A row a transcript shows in its own right: everything but tapbacks and placed stickers (1000 to 3999). */
export const visible = (db: SqliteHandle): string =>
  hasColumn(db, "message", "associated_message_type") ? "(m.associated_message_type IS NULL OR m.associated_message_type NOT BETWEEN 1000 AND 3999)" : "1";

/** Lowest id wins as the root, so a group is always known by its first member. */
class Sets {
  private parent = new Map<number, number>();
  find(id: number): number {
    let root = id;
    for (let next = this.parent.get(root); next !== undefined && next !== root; next = this.parent.get(root)) root = next;
    this.parent.set(id, root);
    return root;
  }
  union(a: number, b: number): number {
    const [x, y] = [this.find(a), this.find(b)];
    const root = Math.min(x, y);
    this.parent.set(x, root);
    this.parent.set(y, root);
    return root;
  }
}

export interface People {
  /** handle ROWID → its person: the lowest ROWID among that person's handle rows. */
  person(handle: number): number;
  /** A person's address as Messages has it ("+15125550101", "jane@example.com"); "" for nobody (handle 0, a deleted row). */
  address(handle: number): string;
  /** Every address a person has handle rows for, the first row's first. */
  addresses(handle: number): string[];
}

/**
 * Handles as people. Messages keeps a row per address per service (the same number once for
 * iMessage, once for SMS), and since macOS 10.15 a `person_centric_id` that ties a person's
 * number and email together. Rows that share either are one person.
 */
export function loadPeople(db: SqliteHandle): People {
  const rows = db.prepare(`SELECT ROWID AS rowid, id, ${pick(db, "handle", "person_centric_id", "who")} FROM handle ORDER BY ROWID`).all() as {
    rowid: number;
    id: string | null;
    who: string | null;
  }[];
  const sets = new Sets();
  const byId = new Map<string, number>();
  const byWho = new Map<string, number>();
  const address = new Map<number, string>();
  for (const row of rows) {
    const id = (row.id ?? "").trim();
    address.set(row.rowid, id);
    if (id) {
      const first = byId.get(id) ?? row.rowid;
      byId.set(id, first);
      sets.union(row.rowid, first);
    }
    if (row.who) {
      const first = byWho.get(row.who) ?? row.rowid;
      byWho.set(row.who, first);
      sets.union(row.rowid, first);
    }
  }
  const members = new Map<number, string[]>();
  for (const row of rows) {
    const root = sets.find(row.rowid);
    const list = members.get(root) ?? [];
    const id = address.get(row.rowid) ?? "";
    if (id && !list.includes(id)) list.push(id);
    members.set(root, list);
  }
  return {
    person: (handle) => sets.find(handle),
    address: (handle) => members.get(sets.find(handle))?.[0] ?? "",
    addresses: (handle) => members.get(sets.find(handle)) ?? [],
  };
}

export interface ChatRow {
  rowid: number;
  guid: string;
  /** 43 is a group, 45 one-to-one. */
  style: number;
  identifier: string;
  service: string;
  /** The name someone gave a group; "" when nobody has. */
  name: string;
  /** The people in it (`People.person` ids), in order. Never Ben himself. */
  people: number[];
}

/** Every chat with the people in it. */
export function loadChats(db: SqliteHandle, people: People): Map<number, ChatRow> {
  const chats = new Map<number, ChatRow>();
  const rows = db.prepare("SELECT ROWID AS rowid, guid, style, chat_identifier AS identifier, service_name AS service, display_name AS name FROM chat ORDER BY ROWID").all() as {
    rowid: number;
    guid: string;
    style: number | null;
    identifier: string | null;
    service: string | null;
    name: string | null;
  }[];
  for (const row of rows) {
    chats.set(row.rowid, { rowid: row.rowid, guid: row.guid, style: row.style ?? 0, identifier: row.identifier ?? "", service: row.service ?? "", name: (row.name ?? "").trim(), people: [] });
  }
  const joins = db.prepare("SELECT chat_id AS chat, handle_id AS handle FROM chat_handle_join ORDER BY chat_id, handle_id").all() as { chat: number; handle: number }[];
  for (const join of joins) {
    const chat = chats.get(join.chat);
    const person = people.person(join.handle);
    if (chat && !chat.people.includes(person)) chat.people.push(person);
  }
  for (const chat of chats.values()) chat.people.sort((a, b) => a - b);
  return chats;
}

/** Whether a chat is a group: Messages' own mark, or more than one other person in it. */
export const isGroup = (chat: ChatRow): boolean => chat.style === 43 || chat.people.length > 1;

/**
 * Chats as conversations: chat ROWID → the lowest chat ROWID of its conversation.
 *
 * As imessage-exporter 5.0.1 does it:
 * - chats tied together in `chat_lookup` (current macOS) are one conversation;
 * - chats with the same people in them are one, so a person's iMessage chat and SMS chat merge;
 * - except that two groups of the same people with different names stay two, and an unnamed chat
 *   of those people joins the first named one.
 *
 * One difference: a group chat and a one-to-one chat are never merged here, whoever is in them.
 */
export function groupChats(db: SqliteHandle, chats: ReadonlyMap<number, ChatRow>): Map<number, number> {
  const sets = new Sets();
  const ids = [...chats.keys()].sort((a, b) => a - b);

  const linked = new Set<number>();
  if (tableSql(db, "chat_lookup") && hasColumn(db, "chat_lookup", "chat") && hasColumn(db, "chat_lookup", "identifier")) {
    const first = new Map<string, number>();
    const rows = db.prepare("SELECT chat, identifier FROM chat_lookup WHERE chat IS NOT NULL AND identifier IS NOT NULL ORDER BY chat").all() as { chat: number; identifier: string }[];
    for (const row of rows) {
      const other = first.get(row.identifier);
      if (other === undefined) first.set(row.identifier, row.chat);
      else sets.union(row.chat, other);
      linked.add(row.chat);
    }
  }

  const keyed = ids.map((id) => chats.get(id) as ChatRow).filter((chat) => chat.people.length > 0);
  // The exporter compares the people alone. Here a group is also never a one-to-one chat, so a
  // group of one person's two addresses doesn't swallow the thread with that person.
  const key = (chat: ChatRow) => `${chat.style === 43 ? "group" : "direct"}:${chat.people.join(",")}`;

  // Named chats merge only with the same people under the same name.
  const firstNamed = new Map<string, number>();
  const anchor = new Map<string, number>();
  for (const chat of keyed) {
    if (!chat.name) continue;
    const named = `${key(chat)}\n${chat.name}`;
    const first = firstNamed.get(named);
    if (first === undefined) firstNamed.set(named, chat.rowid);
    else sets.union(chat.rowid, first);
    if (!anchor.has(key(chat))) anchor.set(key(chat), chat.rowid);
  }

  // Unnamed chats join the first named chat of the same people, else each other. One already
  // tied to a named conversation through chat_lookup is not pulled into a second named one.
  const namedRoots = new Set<number>();
  for (const id of new Set([...keyed.map((c) => c.rowid), ...linked])) if (chats.get(id)?.name) namedRoots.add(sets.find(id));
  for (const chat of keyed) {
    if (chat.name) continue;
    const first = anchor.get(key(chat));
    if (first === undefined) {
      anchor.set(key(chat), chat.rowid);
      continue;
    }
    const rowNamed = namedRoots.has(sets.find(chat.rowid));
    const anchorNamed = namedRoots.has(sets.find(first));
    if (rowNamed && anchorNamed) continue;
    const root = sets.union(chat.rowid, first);
    if (rowNamed || anchorNamed) namedRoots.add(root);
  }

  return new Map(ids.map((id) => [id, sets.find(id)]));
}

export interface ChatTotals {
  /** Messages that count (`counted`). */
  messages: number;
  /** Of those, Ben's own. */
  fromMe: number;
  /** Unix ms; 0 when there are none. */
  firstAt: number;
  lastAt: number;
}

/** Each chat's message totals, in one pass over the join. Chats with no messages are absent. */
export function chatTotals(db: SqliteHandle): Map<number, ChatTotals> {
  const rows = db
    .prepare(
      `SELECT j.chat_id AS chat, COUNT(*) AS messages, SUM(CASE WHEN m.is_from_me = 1 THEN 1 ELSE 0 END) AS fromMe, MIN(${dateMs("m.date")}) AS firstAt, MAX(${dateMs("m.date")}) AS lastAt ` +
        `FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id WHERE ${counted(db)} GROUP BY j.chat_id`,
    )
    .all() as { chat: number; messages: number; fromMe: number | null; firstAt: number | null; lastAt: number | null }[];
  return new Map(rows.map((r) => [r.chat, { messages: Number(r.messages), fromMe: Number(r.fromMe ?? 0), firstAt: Number(r.firstAt ?? 0), lastAt: Number(r.lastAt ?? 0) }]));
}

/**
 * The join's own copy of each message's date, when it can be trusted to order by: it is indexed
 * with the chat (`chat_id, message_date, message_id`), so the newest page of a long chat is read
 * without touching the rest. Old databases lack the column or left it 0; then `m.date` it is.
 */
export function orderDate(db: SqliteHandle, chatIds: readonly number[]): "j.message_date" | "m.date" {
  if (!hasColumn(db, "chat_message_join", "message_date")) return "m.date";
  const unset = db.prepare(`SELECT 1 AS found FROM chat_message_join WHERE chat_id IN (${placeholders(chatIds)}) AND (message_date IS NULL OR message_date = 0) LIMIT 1`).get(...chatIds);
  return unset ? "m.date" : "j.message_date";
}
