import assert from "node:assert/strict";
import { test } from "node:test";
import { handleStats } from "./stats.js";
import { JANE_EMAIL, JANE_NUMBER, T1, UNKNOWN, fixture, ms } from "./testing/fixture.js";

test("handleStats ranks people by how much was said with them", (t) => {
  const { db } = fixture(t);
  assert.deepEqual(handleStats(db), [
    {
      handle: JANE_NUMBER,
      handles: [JANE_NUMBER],
      // Her iMessage chat and her SMS chat, and all seven messages in them, both ways.
      directChats: 2,
      directMessages: 7,
      // Trip Crew, its unnamed twin and Book Club; only "From the unnamed twin" is hers there.
      groupChats: 3,
      groupMessages: 1,
      firstAt: ms(700_000_000),
      lastAt: ms(T1 + 300),
    },
    {
      handle: JANE_EMAIL,
      handles: [JANE_EMAIL],
      // A chat was opened with the address and nothing said in it.
      directChats: 1,
      directMessages: 0,
      groupChats: 3,
      // Tapbacks and renaming the group don't count.
      groupMessages: 3,
      firstAt: ms(T1),
      lastAt: ms(T1 + 400),
    },
    { handle: UNKNOWN, handles: [UNKNOWN], directChats: 1, directMessages: 2, groupChats: 0, groupMessages: 0, firstAt: ms(762_700_000), lastAt: ms(762_700_100) },
  ]);
});
