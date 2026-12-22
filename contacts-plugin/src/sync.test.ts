import assert from "node:assert/strict";
import { test } from "node:test";
import { planAppData } from "./sync.js";
import { daysAgo } from "./runtime.js";

type D = { note: string; goal: number | null; days: number };
const editable = ["note", "goal"] as const;

test("the first pass sends everything and takes nothing", () => {
  const p = planAppData<D>({ local: { note: "hi", goal: 12, days: 4 }, editable, base: null, remote: null });
  assert.deepEqual(p.pull, {});
  assert.deepEqual(p.push, { note: "hi", goal: 12, days: 4 });
  assert.equal(p.ifRev, 0);
  assert.deepEqual(p.base(1), { values: { note: "hi", goal: 12 }, rev: 1 });
});

test("an edit in Contacts comes into the app; what the app computes still goes out", () => {
  const p = planAppData<D>({
    local: { note: "hi", goal: 12, days: 5 },
    editable,
    base: { values: { note: "hi", goal: 12 }, rev: 3 },
    remote: { data: { note: "call her Sunday", goal: 12, days: 4 }, rev: 4 },
  });
  assert.deepEqual(p.pull, { note: "call her Sunday" });
  assert.deepEqual(p.push, { note: "call her Sunday", goal: 12, days: 5 });
  assert.equal(p.ifRev, 4);
  assert.deepEqual(p.base(5).values, { note: "call her Sunday", goal: 12 });
});

test("edited on both sides, the app's wins; nothing new on either side sends nothing", () => {
  const both = planAppData<D>({
    local: { note: "mine", goal: 12, days: 4 },
    editable,
    base: { values: { note: "old", goal: 12 }, rev: 3 },
    remote: { data: { note: "theirs", goal: 12, days: 4 }, rev: 4 },
  });
  assert.deepEqual(both.pull, {});
  assert.equal(both.push?.note, "mine");
  const still = planAppData<D>({
    local: { note: "a", goal: null, days: 1 },
    editable,
    base: { values: { note: "a", goal: null }, rev: 2 },
    remote: { data: { note: "a", goal: null, days: 1 }, rev: 2 },
  });
  assert.equal(still.push, null);
});

test("daysAgo says a day as people do", () => {
  const today = new Date(2026, 11, 21);
  assert.equal(daysAgo("2026-12-21", today), "today");
  assert.equal(daysAgo("2026-12-20", today), "yesterday");
  assert.equal(daysAgo("2026-12-11", today), "10 days ago");
  assert.equal(daysAgo("2026-11-01", today), "7 weeks ago");
  assert.equal(daysAgo(null, today), "never");
});
