// How much has been said with each person: what a contacts picker ranks by.

import type { SqliteHandle } from "@btkulka/sqlite-store";
import { chatTotals, counted, isGroup, loadChats, loadPeople } from "./chats.js";
import { dateMs } from "./dates.js";

export interface HandleStats {
  /** The person's address as Messages has it ("+15125550101", "jane@example.com"). */
  handle: string;
  /** Every address Messages ties to the same person, `handle` first. */
  handles: string[];
  /** One-to-one chat rows with them (their iMessage chat and their SMS chat are two). */
  directChats: number;
  /** Messages in those chats, both ways. */
  directMessages: number;
  /** Group chats they are in. */
  groupChats: number;
  /** Messages they sent in group chats. */
  groupMessages: number;
  /** Unix ms of the first and last of those messages; 0 when there are none. */
  firstAt: number;
  lastAt: number;
}

/**
 * Per person: their direct chats and the messages in them, the groups they are in and what
 * they sent there, and the first and last dates. The most talked-to first. Only messages that
 * count are counted (no tapbacks, no group events).
 */
export function handleStats(db: SqliteHandle): HandleStats[] {
  const people = loadPeople(db);
  const chats = loadChats(db, people);
  const totals = chatTotals(db);
  const stats = new Map<number, HandleStats>();
  const of = (person: number): HandleStats | undefined => {
    const handle = people.address(person);
    if (!handle) return undefined;
    let s = stats.get(person);
    if (!s) stats.set(person, (s = { handle, handles: people.addresses(person), directChats: 0, directMessages: 0, groupChats: 0, groupMessages: 0, firstAt: 0, lastAt: 0 }));
    return s;
  };
  const widen = (s: HandleStats, first: number, last: number) => {
    if (first && (!s.firstAt || first < s.firstAt)) s.firstAt = first;
    if (last > s.lastAt) s.lastAt = last;
  };

  for (const chat of chats.values()) {
    for (const person of chat.people) {
      const s = of(person);
      if (!s) continue;
      if (isGroup(chat)) {
        s.groupChats++;
        continue;
      }
      const t = totals.get(chat.rowid);
      s.directChats++;
      s.directMessages += t?.messages ?? 0;
      if (t) widen(s, t.firstAt, t.lastAt);
    }
  }

  const sent = db
    .prepare(
      `SELECT j.chat_id AS chat, m.handle_id AS handle, COUNT(*) AS messages, MIN(${dateMs("m.date")}) AS firstAt, MAX(${dateMs("m.date")}) AS lastAt ` +
        `FROM chat_message_join j JOIN message m ON m.ROWID = j.message_id WHERE ${counted(db)} AND m.is_from_me = 0 AND m.handle_id != 0 GROUP BY j.chat_id, m.handle_id`,
    )
    .all() as { chat: number; handle: number; messages: number; firstAt: number | null; lastAt: number | null }[];
  for (const row of sent) {
    const chat = chats.get(row.chat);
    if (!chat || !isGroup(chat)) continue;
    const s = of(people.person(row.handle));
    if (!s) continue;
    s.groupMessages += Number(row.messages);
    widen(s, Number(row.firstAt ?? 0), Number(row.lastAt ?? 0));
  }

  return [...stats.values()].sort((a, b) => b.directMessages + b.groupMessages - (a.directMessages + a.groupMessages) || b.lastAt - a.lastAt || a.handle.localeCompare(b.handle));
}
