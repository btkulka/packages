import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { listConversations } from "./conversations.js";
import { CHAT, JANE_EMAIL, JANE_NUMBER, T0, T1, UNKNOWN, fixture, ms } from "./testing/fixture.js";

test("conversations come most recent first, with chats of the same people merged", (t) => {
  const { db } = fixture(t);
  const list = listConversations(db, { nameFor: (handle) => (handle === JANE_NUMBER ? "Jane Doe" : undefined) });
  assert.deepEqual(
    list.map((c) => [c.displayName, c.chatIds]),
    [
      [UNKNOWN, [CHAT.unknown]],
      ["Book Club", [CHAT.bookClub]],
      // The unnamed chat of the same people joined the named one; the other named group stays apart.
      ["Trip Crew", [CHAT.tripCrew, CHAT.unnamedTwin]],
      // Her iMessage chat and her SMS chat are one conversation.
      ["Jane Doe", [CHAT.direct, CHAT.sms]],
    ],
  );
});

test("a merged one-to-one conversation", (t) => {
  const { db } = fixture(t);
  const jane = listConversations(db).find((c) => c.id === String(CHAT.direct));
  assert.deepEqual(jane, {
    id: "1",
    chatIds: [CHAT.direct, CHAT.sms],
    participants: [JANE_NUMBER],
    isGroup: false,
    // No names given: the address stands in.
    displayName: JANE_NUMBER,
    services: ["iMessage", "SMS"],
    // Seven that count, the unsent one among them; two are Ben's.
    messageCount: 7,
    fromMe: 2,
    firstAt: ms(700_000_000),
    lastAt: ms(T0 + 120),
    lastPreview: "Attachment: IMG_1234.HEIC",
  });
});

test("a group counts messages, not tapbacks or events", (t) => {
  const { db } = fixture(t);
  const crew = listConversations(db, { nameFor: (handle) => ({ [JANE_NUMBER]: "Jane Doe", [JANE_EMAIL]: "Jane (work)" })[handle] }).find((c) => c.displayName === "Trip Crew");
  assert.equal(crew?.isGroup, true);
  assert.deepEqual(crew?.participants, [JANE_NUMBER, JANE_EMAIL]);
  // "who is driving?", "I can drive", the thread reply and the unnamed twin's one; five tapbacks and three events don't count.
  assert.equal(crew?.messageCount, 4);
  assert.equal(crew?.fromMe, 1);
  assert.equal(crew?.firstAt, ms(T1));
  assert.equal(crew?.lastAt, ms(T1 + 300));
  assert.equal(crew?.lastPreview, "From the unnamed twin");
});

test("previews say what a message with no text is", (t) => {
  const { db } = fixture(t);
  const previews = Object.fromEntries(listConversations(db).map((c) => [c.id, c.lastPreview]));
  assert.equal(previews[CHAT.direct], "Attachment: IMG_1234.HEIC");
  assert.equal(previews[CHAT.unknown], "2 attachments");
  assert.equal(previews[CHAT.bookClub], "Chapter 4 by Friday");
});

test("an unnamed group is named for its people", (t) => {
  const { path } = fixture(t);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec(`UPDATE chat SET display_name = '' WHERE ROWID IN (${CHAT.tripCrew}, ${CHAT.bookClub})`);
  const list = listConversations(db, { nameFor: (handle) => (handle === JANE_NUMBER ? "Jane Doe" : undefined) });
  const group = list.find((c) => c.isGroup);
  // With no names to tell them apart, every chat of those two people is one conversation.
  assert.deepEqual(group?.chatIds, [CHAT.tripCrew, CHAT.unnamedTwin, CHAT.bookClub]);
  assert.equal(group?.displayName, `Jane Doe, ${JANE_EMAIL}`);
});

test("chats nothing was said in are listed only on request", (t) => {
  const { db } = fixture(t);
  assert.equal(listConversations(db).some((c) => c.chatIds.includes(CHAT.empty)), false);
  const empty = listConversations(db, { includeEmpty: true }).find((c) => c.chatIds.includes(CHAT.empty));
  assert.deepEqual([empty?.messageCount, empty?.lastAt, empty?.lastPreview, empty?.displayName], [0, 0, "", JANE_EMAIL]);
  // Last, having no date.
  assert.equal(listConversations(db, { includeEmpty: true }).at(-1)?.id, String(CHAT.empty));
});

test("handles Messages ties to one person are one participant", (t) => {
  const { path } = fixture(t);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  // Jane's number and her email, known to be the same person.
  db.exec("UPDATE handle SET person_centric_id = 'person-jane' WHERE ROWID IN (1, 2, 3)");
  const list = listConversations(db, { includeEmpty: true, nameFor: (handle) => (handle === JANE_EMAIL ? "Jane Doe" : undefined) });
  const direct = list.find((c) => c.id === String(CHAT.direct));
  // The chat opened with her email is now the same conversation as the two with her number,
  // and a name known for any of her addresses names her.
  assert.deepEqual(direct?.chatIds, [CHAT.direct, CHAT.sms, CHAT.empty]);
  assert.deepEqual(direct?.participants, [JANE_NUMBER]);
  assert.equal(direct?.displayName, "Jane Doe");
  // The groups are now of one other person, and still groups.
  assert.equal(list.find((c) => c.displayName === "Trip Crew")?.isGroup, true);
});

test("chats tied together in chat_lookup are one conversation", (t) => {
  const { path } = fixture(t);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  // Current macOS notes that a chat with a new number carries on an old one.
  db.exec(`CREATE TABLE chat_lookup (identifier TEXT, domain TEXT, chat INTEGER, priority INTEGER);
           INSERT INTO chat_lookup (identifier, chat) VALUES ('same-thread', ${CHAT.direct}), ('same-thread', ${CHAT.unknown}), ('alone', ${CHAT.bookClub});`);
  const merged = listConversations(db).find((c) => c.id === String(CHAT.direct));
  assert.deepEqual(merged?.chatIds, [CHAT.direct, CHAT.sms, CHAT.unknown]);
  assert.deepEqual(merged?.participants, [JANE_NUMBER, UNKNOWN]);
  assert.equal(merged?.messageCount, 9);
});

test("a database from before a column existed still lists", (t) => {
  const { path } = fixture(t);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  // The join's date left unset, as on rows older than the column: the order falls back to the message's own.
  db.exec("UPDATE chat_message_join SET message_date = 0");
  assert.equal(listConversations(db).find((c) => c.id === String(CHAT.direct))?.lastPreview, "Attachment: IMG_1234.HEIC");
});
