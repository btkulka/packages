// Test-only: a chat.db with Messages' real schema and a handful of conversations in it.
//
// The schema is upstream's test database (imessage-exporter 5.0.1,
// imessage-database/test_data/db/test.db) with its triggers dropped, kept as
// fixtures/chat-schema.sql; the attributedBody samples are upstream's typedstream files, kept
// as fixtures/typedstream.json. Excluded from the CommonJS build and never imported by
// src/index.ts.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type { SqliteDriver } from "@btkulka/sqlite-store";

export const driver = DatabaseSync as unknown as SqliteDriver;

const fixtures = (name: string): string => fileURLToPath(new URL(`../../../fixtures/${name}`, import.meta.url));

/** One of upstream's attributedBody samples ("AttributedBodyTextOnly", "LongMessage"…). */
export function sample(name: string): Uint8Array {
  const all = JSON.parse(readFileSync(fixtures("typedstream.json"), "utf8")) as Record<string, string>;
  if (!all[name]) throw new Error(`no typedstream sample ${name}`);
  return new Uint8Array(Buffer.from(all[name], "base64"));
}

/** A 36-character guid for message `n`: the exporter only follows tapbacks and replies to guids of that length. */
export const guid = (n: number): string => `${String(n).padStart(8, "0")}-AAAA-4AAA-8AAA-AAAAAAAAAAAA`;

/** 2025-03-01 12:00:00 UTC, in seconds since 2001: the day the direct chat's messages are from. */
export const T0 = 762_523_200;
/** The group's day. */
export const T1 = 762_600_000;
/** Seconds since 2001 as Unix ms. */
export const ms = (seconds: number): number => (seconds + 978_307_200) * 1000;

export const JANE_NUMBER = "+15125550101";
export const JANE_EMAIL = "jane@example.com";
export const UNKNOWN = "+15125550199";
export const SAM = "+15125550142";

/** Chat ROWIDs. */
export const CHAT = { direct: 1, sms: 2, tripCrew: 3, unknown: 4, unnamedTwin: 5, bookClub: 6, empty: 7 } as const;

interface Seed {
  id: number;
  chat: number;
  /** Seconds since 2001. */
  at: number;
  /** handle ROWID; 0 with `me`. */
  from?: number;
  me?: boolean;
  text?: string | null;
  body?: Uint8Array;
  service?: string;
  /** associated_message_type and the message it points at. */
  tapback?: [type: number, target: number, emoji?: string];
  replyTo?: number;
  edited?: boolean;
  unsent?: boolean;
  /** item_type, group_action_type, other_handle, group_title. */
  event?: [item: number, action: number, other?: number, title?: string];
  files?: [name: string, mime: string][];
}

const MESSAGES: Seed[] = [
  // Jane, one-to-one: an iMessage chat and an older SMS chat with the same number.
  { id: 1, chat: CHAT.direct, at: T0, from: 1, text: "Hey! Are we still on for Saturday?" },
  { id: 2, chat: CHAT.direct, at: T0 + 60, me: true, text: "Yes, 7pm works.\nBring the speaker" },
  { id: 3, chat: CHAT.sms, at: 700_000_000, from: 2, text: "Old SMS from before iMessage", service: "SMS" },
  { id: 10, chat: CHAT.direct, at: T0 + 90, me: true, text: null, body: sample("AttributedBodyTextOnly") },
  { id: 11, chat: CHAT.direct, at: T0 + 100, from: 1, text: "See you at seven", edited: true },
  { id: 12, chat: CHAT.direct, at: T0 + 110, from: 1, text: null, unsent: true },
  { id: 9, chat: CHAT.direct, at: T0 + 120, from: 1, text: "￼", files: [["IMG_1234.HEIC", "image/heic"]] },
  // Trip Crew: Jane's number and her email, later Sam.
  { id: 17, chat: CHAT.tripCrew, at: T1 - 50, from: 3, event: [2, 0, undefined, "Trip Crew"] },
  { id: 18, chat: CHAT.tripCrew, at: T1 - 40, me: true, event: [1, 0, 5] },
  { id: 4, chat: CHAT.tripCrew, at: T1, from: 3, text: "Group: who is driving?" },
  { id: 5, chat: CHAT.tripCrew, at: T1 + 60, me: true, text: "I can drive" },
  { id: 6, chat: CHAT.tripCrew, at: T1 + 90, from: 3, text: "Loved “I can drive”", tapback: [2000, 5] },
  { id: 8, chat: CHAT.tripCrew, at: T1 + 120, from: 3, text: "Replying in thread: thanks!", replyTo: 5 },
  { id: 13, chat: CHAT.tripCrew, at: T1 + 130, from: 1, text: "Liked “I can drive”", tapback: [2001, 5] },
  { id: 14, chat: CHAT.tripCrew, at: T1 + 140, from: 1, text: "Removed a like from “I can drive”", tapback: [3001, 5] },
  { id: 15, chat: CHAT.tripCrew, at: T1 + 150, from: 3, text: "Emphasized “I can drive”", tapback: [2004, 5] },
  { id: 16, chat: CHAT.tripCrew, at: T1 + 160, me: true, text: "Reacted 🎉 to “Group: who is driving?”", tapback: [2006, 4, "🎉"] },
  { id: 19, chat: CHAT.tripCrew, at: T1 + 200, from: 5, event: [3, 0] },
  // The same people in a chat nobody named: it joins Trip Crew. Under another name it stays apart.
  { id: 20, chat: CHAT.unnamedTwin, at: T1 + 300, from: 1, text: "From the unnamed twin" },
  { id: 21, chat: CHAT.bookClub, at: T1 + 400, from: 3, text: "Chapter 4 by Friday" },
  // A number that is in nobody's contacts.
  { id: 7, chat: CHAT.unknown, at: 762_700_000, from: 4, text: 'Unknown number says hi, with a comma, and "quotes"' },
  { id: 22, chat: CHAT.unknown, at: 762_700_100, me: true, text: "￼￼", files: [["map.png", "image/png"], ["route.pdf", "application/pdf"]] },
];

/** Write the fixture database at `path`. */
export function writeFixture(path: string): string {
  const db = new DatabaseSync(path);
  try {
    db.exec(readFileSync(fixtures("chat-schema.sql"), "utf8"));
    db.exec(`
      INSERT INTO handle (ROWID, id, country, service) VALUES
        (1, '${JANE_NUMBER}', 'us', 'iMessage'), (2, '${JANE_NUMBER}', 'us', 'SMS'), (3, '${JANE_EMAIL}', 'us', 'iMessage'),
        (4, '${UNKNOWN}', 'us', 'iMessage'), (5, '${SAM}', 'us', 'iMessage');
      INSERT INTO chat (ROWID, guid, style, chat_identifier, service_name, display_name) VALUES
        (${CHAT.direct}, 'iMessage;-;${JANE_NUMBER}', 45, '${JANE_NUMBER}', 'iMessage', ''),
        (${CHAT.sms}, 'SMS;-;${JANE_NUMBER}', 45, '${JANE_NUMBER}', 'SMS', ''),
        (${CHAT.tripCrew}, 'iMessage;+;chat111', 43, 'chat111', 'iMessage', 'Trip Crew'),
        (${CHAT.unknown}, 'iMessage;-;${UNKNOWN}', 45, '${UNKNOWN}', 'iMessage', ''),
        (${CHAT.unnamedTwin}, 'iMessage;+;chat222', 43, 'chat222', 'iMessage', ''),
        (${CHAT.bookClub}, 'iMessage;+;chat333', 43, 'chat333', 'iMessage', 'Book Club'),
        (${CHAT.empty}, 'iMessage;-;${JANE_EMAIL}', 45, '${JANE_EMAIL}', 'iMessage', '');
      INSERT INTO chat_handle_join (chat_id, handle_id) VALUES
        (${CHAT.direct}, 1), (${CHAT.sms}, 2), (${CHAT.tripCrew}, 1), (${CHAT.tripCrew}, 3), (${CHAT.unknown}, 4),
        (${CHAT.unnamedTwin}, 1), (${CHAT.unnamedTwin}, 3), (${CHAT.bookClub}, 1), (${CHAT.bookClub}, 3), (${CHAT.empty}, 3);
    `);
    const message = db.prepare(
      `INSERT INTO message (ROWID, guid, text, attributedBody, handle_id, date, is_from_me, service, associated_message_type, associated_message_guid, associated_message_emoji,
         thread_originator_guid, thread_originator_part, date_edited, date_retracted, item_type, group_action_type, other_handle, group_title, cache_has_attachments,
         is_read, is_delivered, is_sent, is_finished)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, 1)`,
    );
    const join = db.prepare("INSERT INTO chat_message_join (chat_id, message_id, message_date) VALUES (?, ?, ?)");
    const attachment = db.prepare("INSERT INTO attachment (guid, original_guid, filename, mime_type, transfer_name, total_bytes) VALUES (?, ?, ?, ?, ?, 1024)");
    const attach = db.prepare("INSERT INTO message_attachment_join (message_id, attachment_id) VALUES (?, ?)");
    for (const m of MESSAGES) {
      const date = BigInt(m.at) * 1_000_000_000n;
      const [item = 0, action = 0, other = 0, title = null] = m.event ?? [];
      message.run(
        m.id,
        guid(m.id),
        m.text === undefined ? null : m.text,
        m.body ?? null,
        m.me ? 0 : (m.from ?? 0),
        date,
        m.me ? 1 : 0,
        m.service ?? "iMessage",
        m.tapback?.[0] ?? 0,
        m.tapback ? `p:0/${guid(m.tapback[1])}` : null,
        m.tapback?.[2] ?? null,
        m.replyTo ? guid(m.replyTo) : null,
        m.replyTo ? "0:0:11" : null,
        m.edited ? date + 30_000_000_000n : 0,
        m.unsent ? date + 30_000_000_000n : 0,
        item,
        action,
        other,
        title,
        m.files?.length ? 1 : 0,
        m.me ? 1 : 0,
      );
      join.run(m.chat, m.id, date);
      (m.files ?? []).forEach(([name, mime], n) => {
        const id = `at_${n}_${guid(m.id)}`;
        const added = attachment.run(id, id, `~/Library/Messages/Attachments/ab/${String(m.id).padStart(2, "0")}/${guid(m.id)}/${name}`, mime, name);
        attach.run(m.id, added.lastInsertRowid);
      });
    }
  } finally {
    db.close();
  }
  return path;
}

export interface Fixture {
  /** A temp folder, removed when the test ends. */
  dir: string;
  /** The fixture database in it. */
  path: string;
  /** A path inside the folder. */
  file(...parts: string[]): string;
  /** A read-only handle on the database, closed when the test ends. */
  db: DatabaseSync;
}

// Folders Windows wouldn't remove yet. A test's own handles close in after hooks registered after the
// fixture's, so on Windows (which won't delete an open file) the folder goes at exit instead.
const leftovers: string[] = [];
process.once("exit", () => {
  for (const dir of leftovers) rmSync(dir, { recursive: true, force: true });
});

export function fixture(t: { after(fn: () => void): void }): Fixture {
  const dir = mkdtempSync(join(tmpdir(), "imessage-kit-test-"));
  const path = writeFixture(join(dir, "chat.db"));
  const db = new DatabaseSync(path, { readOnly: true });
  t.after(() => {
    try {
      db.close();
    } catch {
      // already closed
    }
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EBUSY" && (e as NodeJS.ErrnoException).code !== "EPERM") throw e;
      leftovers.push(dir);
    }
  });
  return { dir, path, file: (...parts) => join(dir, ...parts), db };
}
