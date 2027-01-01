import assert from "node:assert/strict";
import { test } from "node:test";
import { PlistUid, parseBplist, unarchive } from "./plist.js";
import { JANE_CARD } from "./testing/library.js";

test("parseBplist reads a keyed archive's objects, references as uids", () => {
  const root = parseBplist(JANE_CARD) as Record<string, unknown>;
  assert.equal(root.$archiver, "NSKeyedArchiver");
  assert.deepEqual((root.$top as Record<string, unknown>).root, new PlistUid(1));
  // A string with an accent is written as UTF-16.
  assert.ok((root.$objects as unknown[]).includes("Doé"));
});

test("unarchive gives the dictionary as plain values", () => {
  assert.deepEqual(unarchive(JANE_CARD), { "first-name": "Jane", "phone-numbers": ["+15125550101"], "last-name": "Doé", version: 2 });
});

test("bytes that aren't a binary plist give undefined", () => {
  assert.equal(parseBplist(Buffer.from("not a plist at all, not even close to one")), undefined);
  assert.equal(parseBplist(JANE_CARD.subarray(0, JANE_CARD.length - 10)), undefined);
  assert.equal(unarchive(Buffer.from("bplist00")), undefined);
});
