import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { attachmentFile, expandHome } from "./attachments.js";
import { messages, tapbackTarget } from "./messages.js";
import { CHAT, JANE_EMAIL, JANE_NUMBER, SAM, T0, T1, fixture, guid, ms } from "./testing/fixture.js";

const HOME = "/Users/someone";

test("a conversation's messages come newest first, across its chats", (t) => {
  const { db } = fixture(t);
  const page = messages(db, [CHAT.direct, CHAT.sms], { home: HOME });
  assert.deepEqual(
    page.map((m) => [m.rowid, m.service, m.isFromMe, m.sender, m.text]),
    [
      [9, "iMessage", false, JANE_NUMBER, ""],
      [12, "iMessage", false, JANE_NUMBER, ""],
      [11, "iMessage", false, JANE_NUMBER, "See you at seven"],
      // No text column for this one: it is read out of attributedBody.
      [10, "iMessage", true, null, "Noter test"],
      [2, "iMessage", true, null, "Yes, 7pm works.\nBring the speaker"],
      [1, "iMessage", false, JANE_NUMBER, "Hey! Are we still on for Saturday?"],
      // From the SMS chat, two years earlier.
      [3, "SMS", false, JANE_NUMBER, "Old SMS from before iMessage"],
    ],
  );
  assert.equal(page[0].at, ms(T0 + 120));
  assert.equal(page[0].guid, guid(9));
  assert.deepEqual([page[1].unsent, page[1].edited], [true, false]);
  assert.deepEqual([page[2].unsent, page[2].edited], [false, true]);
});

test("attachments come with the message, the placeholder out of its text", (t) => {
  const { db } = fixture(t);
  const [photo] = messages(db, [CHAT.direct], { home: HOME, limit: 1 });
  assert.equal(photo.text, "");
  assert.deepEqual(photo.attachments, [{ id: 1, name: "IMG_1234.HEIC", mime: "image/heic", path: `${HOME}/Library/Messages/Attachments/ab/09/${guid(9)}/IMG_1234.HEIC` }]);
  const [two] = messages(db, [CHAT.unknown], { home: HOME, limit: 1 });
  assert.deepEqual(
    two.attachments.map((a) => [a.id, a.name, a.mime]),
    [
      [2, "map.png", "image/png"],
      [3, "route.pdf", "application/pdf"],
    ],
  );
});

test("attachmentFile gives the file behind an id", (t) => {
  const { db } = fixture(t);
  assert.deepEqual(attachmentFile(db, 3, { home: HOME }), { path: `${HOME}/Library/Messages/Attachments/ab/22/${guid(22)}/route.pdf`, mime: "application/pdf", name: "route.pdf" });
  assert.equal(attachmentFile(db, 99), undefined);
  assert.equal(expandHome("~/Library/Messages", HOME), `${HOME}/Library/Messages`);
  assert.equal(expandHome("/already/absolute", HOME), "/already/absolute");
});

test("tapbacks are folded onto their message as they stand now", (t) => {
  const { db } = fixture(t);
  const page = messages(db, [CHAT.tripCrew, CHAT.unnamedTwin]);
  // None of the five tapback rows is a message of its own.
  assert.deepEqual(
    page.map((m) => m.rowid),
    [20, 19, 8, 5, 4, 18, 17],
  );
  const drive = page.find((m) => m.rowid === 5);
  // Jane loved it, then emphasized it instead; her other address liked it and took that back.
  assert.deepEqual(drive?.tapbacks, [{ kind: "emphasized", isFromMe: false, sender: JANE_EMAIL, at: ms(T1 + 150) }]);
  assert.deepEqual(page.find((m) => m.rowid === 4)?.tapbacks, [{ kind: "emoji", emoji: "🎉", isFromMe: true, sender: null, at: ms(T1 + 160) }]);
});

test("a tapback finds its message from any page", (t) => {
  const { db } = fixture(t);
  // The page holding "I can drive" ends before the tapbacks were sent.
  const older = messages(db, [CHAT.tripCrew, CHAT.unnamedTwin], { before: guid(8), limit: 2 });
  assert.deepEqual(
    older.map((m) => [m.rowid, m.tapbacks.map((b) => b.kind)]),
    [
      [5, ["emphasized"]],
      [4, ["emoji"]],
    ],
  );
});

test("tapbackTarget reads both forms of the pointer", () => {
  assert.equal(tapbackTarget(`p:0/${guid(5)}`), guid(5));
  assert.equal(tapbackTarget(`p:12/${guid(5)}`), guid(5));
  assert.equal(tapbackTarget(`bp:${guid(5)}`), guid(5));
  assert.equal(tapbackTarget(guid(5)), guid(5));
  assert.equal(tapbackTarget(null), null);
});

test("thread replies point at the message they hang from", (t) => {
  const { db } = fixture(t);
  const reply = messages(db, [CHAT.tripCrew]).find((m) => m.rowid === 8);
  assert.deepEqual([reply?.isReply, reply?.threadOriginator], [true, guid(5)]);
  const plain = messages(db, [CHAT.tripCrew]).find((m) => m.rowid === 4);
  assert.deepEqual([plain?.isReply, plain?.threadOriginator], [false, null]);
});

test("group events are rows without a bubble", (t) => {
  const { db } = fixture(t);
  const events = messages(db, [CHAT.tripCrew])
    .filter((m) => m.event)
    .map((m) => [m.rowid, m.isFromMe, m.sender, m.event]);
  assert.deepEqual(events, [
    [19, false, SAM, { kind: "left" }],
    [18, true, null, { kind: "added", who: SAM }],
    [17, false, JANE_EMAIL, { kind: "renamed", name: "Trip Crew" }],
  ]);
});

test("pages follow one another without a gap or a repeat", (t) => {
  const { db } = fixture(t);
  const chats = [CHAT.direct, CHAT.sms];
  const seen: number[] = [];
  let before: string | undefined;
  for (;;) {
    const page = messages(db, chats, { limit: 3, ...(before ? { before } : {}) });
    if (!page.length) break;
    assert.ok(page.length <= 3);
    seen.push(...page.map((m) => m.rowid));
    before = page[page.length - 1].guid;
  }
  assert.deepEqual(seen, [9, 12, 11, 10, 2, 1, 3]);
});

test("messages sent in the same instant keep one order", (t) => {
  const { path } = fixture(t);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  // Three messages a nanosecond apart, and two at exactly the same one.
  const at = BigInt(T0 + 500) * 1_000_000_000n;
  const insert = db.prepare("INSERT INTO message (ROWID, guid, text, handle_id, date, is_from_me, service) VALUES (?, ?, ?, 1, ?, 0, 'iMessage')");
  const join = db.prepare("INSERT INTO chat_message_join (chat_id, message_id, message_date) VALUES (?, ?, ?)");
  [at + 2n, at + 1n, at + 1n, at].forEach((date, n) => {
    insert.run(100 + n, guid(100 + n), `burst ${n}`, date);
    join.run(n % 2 ? CHAT.sms : CHAT.direct, 100 + n, date);
  });
  const order: number[] = [];
  let before: string | undefined;
  for (let i = 0; i < 4; i++) {
    const [m] = messages(db, [CHAT.direct, CHAT.sms], { limit: 1, ...(before ? { before } : {}) });
    order.push(m.rowid);
    before = m.guid;
  }
  // By the exact date, then the later row first.
  assert.deepEqual(order, [100, 102, 101, 103]);
});

test("nothing to show is an empty page", (t) => {
  const { db } = fixture(t);
  assert.deepEqual(messages(db, []), []);
  assert.deepEqual(messages(db, [CHAT.empty]), []);
  assert.deepEqual(messages(db, [CHAT.direct], { before: "no-such-guid" }), []);
  assert.deepEqual(messages(db, [CHAT.direct, CHAT.sms], { before: guid(3) }), []);
});

test("the join's dates left unset, the order comes from the messages", (t) => {
  const { path } = fixture(t);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec("UPDATE chat_message_join SET message_date = 0");
  assert.deepEqual(
    messages(db, [CHAT.direct, CHAT.sms], { limit: 3 }).map((m) => m.rowid),
    [9, 12, 11],
  );
  assert.deepEqual(
    messages(db, [CHAT.direct, CHAT.sms], { limit: 3, before: guid(11) }).map((m) => m.rowid),
    [10, 2, 1],
  );
});
