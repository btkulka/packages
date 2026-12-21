import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { listConversations } from "./conversations.js";
import { messages } from "./messages.js";
import { sliceChatDb } from "./slice.js";
import { CHAT, driver, fixture } from "./testing/fixture.js";

const count = (db: DatabaseSync, table: string): number => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

test("a slice holds the chosen chats and nothing of the others", (t) => {
  const f = fixture(t);
  const result = sliceChatDb(driver, f.path, f.file("slice.db"), [CHAT.direct, CHAT.sms]);
  assert.deepEqual(result, { path: f.file("slice.db"), chats: 2, messages: 7, attachments: 1 });

  const slice = new DatabaseSync(result.path, { readOnly: true });
  t.after(() => slice.close());
  assert.equal(count(slice, "chat"), 2);
  assert.equal(count(slice, "chat_handle_join"), 2);
  assert.equal(count(slice, "chat_message_join"), 7);
  assert.equal(count(slice, "message"), 7);
  assert.equal(count(slice, "message_attachment_join"), 1);
  assert.equal(count(slice, "attachment"), 1);
  // Handles are copied whole: the exporter names everyone it meets from them.
  assert.equal(count(slice, "handle"), 5);
  // It reads the way the source does.
  assert.deepEqual(messages(slice, [CHAT.direct, CHAT.sms]), messages(f.db, [CHAT.direct, CHAT.sms]));
  assert.deepEqual(listConversations(slice), listConversations(f.db).filter((c) => c.id === String(CHAT.direct)));
});

test("a group's slice brings its tapbacks, replies and events", (t) => {
  const f = fixture(t);
  const result = sliceChatDb(driver, f.path, f.file("slice.db"), [CHAT.tripCrew, CHAT.unnamedTwin]);
  assert.deepEqual([result.chats, result.messages, result.attachments], [2, 12, 0]);
  const slice = new DatabaseSync(result.path, { readOnly: true });
  t.after(() => slice.close());
  assert.deepEqual(messages(slice, [CHAT.tripCrew, CHAT.unnamedTwin]), messages(f.db, [CHAT.tripCrew, CHAT.unnamedTwin]));
});

test("dates and blobs cross exactly", (t) => {
  const f = fixture(t);
  const src = new DatabaseSync(f.path);
  // A date with every digit in use: a JS number would round its last three.
  src.exec("UPDATE message SET date = 762523200123456789 WHERE ROWID = 1");
  src.close();
  sliceChatDb(driver, f.path, f.file("slice.db"), [CHAT.direct]);
  const slice = new DatabaseSync(f.file("slice.db"), { readOnly: true });
  t.after(() => slice.close());
  const exact = "SELECT ROWID AS rowid, CAST(date AS TEXT) AS date, hex(attributedBody) AS body, CAST(date_edited AS TEXT) AS edited FROM message WHERE ROWID IN (1, 10, 11) ORDER BY ROWID";
  const rows = slice.prepare(exact).all();
  assert.deepEqual(rows, f.db.prepare(exact).all());
  assert.equal((rows[0] as { date: string }).date, "762523200123456789");
  assert.ok((rows[1] as { body: string }).body.length > 400);
});

test("the schema comes across without the triggers", (t) => {
  const f = fixture(t);
  const src = new DatabaseSync(f.path);
  // As in Messages' own file: a trigger that calls a function only Messages defines.
  src.exec("CREATE TRIGGER after_delete_on_message_plugin AFTER DELETE ON message BEGIN SELECT after_delete_message_plugin(OLD.ROWID, OLD.guid); END;");
  src.close();
  sliceChatDb(driver, f.path, f.file("slice.db"), [CHAT.unknown]);

  const slice = new DatabaseSync(f.file("slice.db"));
  t.after(() => slice.close());
  const of = (db: DatabaseSync, type: string) => (db.prepare("SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name").all(type) as { name: string }[]).map((r) => r.name);
  assert.deepEqual(of(slice, "table"), of(f.db, "table"));
  assert.deepEqual(of(slice, "index"), of(f.db, "index"));
  assert.deepEqual(of(slice, "trigger"), []);
  // So a write that would have fired it goes through.
  slice.exec("DELETE FROM message");
  assert.equal(count(slice, "message"), 0);
});

test("the source is only read", (t) => {
  const f = fixture(t);
  f.db.close();
  const before = [readFileSync(f.path), statSync(f.path).mtimeMs] as const;
  sliceChatDb(driver, f.path, f.file("slice.db"), [CHAT.direct, CHAT.tripCrew]);
  assert.ok(readFileSync(f.path).equals(before[0]));
  assert.equal(statSync(f.path).mtimeMs, before[1]);
});

test("it refuses to write over a file, or to copy nothing", (t) => {
  const f = fixture(t);
  assert.throws(() => sliceChatDb(driver, f.path, f.path, [CHAT.direct]), /already exists/);
  assert.throws(() => sliceChatDb(driver, f.path, f.file("slice.db"), []), /no chats/);
  assert.throws(() => sliceChatDb(driver, f.file("gone.db"), f.file("slice.db"), [CHAT.direct]), { code: "ENOENT" });
});

test("chats that aren't there make an empty slice, not an error", (t) => {
  const f = fixture(t);
  const result = sliceChatDb(driver, f.path, f.file("slice.db"), [999]);
  assert.deepEqual([result.chats, result.messages, result.attachments], [0, 0, 0]);
});
