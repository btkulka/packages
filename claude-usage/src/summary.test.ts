import { test } from "node:test";
import assert from "node:assert/strict";
import { itemize, ledgerFor, normalSplit, periodsOf, splitPeriods, takeLine, newSession, finishSession, costOf, tokOfUsage } from "./index.js";

const periods = periodsOf("2026-09-05", "2026-10-10");
const tok = (out: number) => ({ in: 0, out, cr: 0, cw5: 0, cw1: 0 });
const item = (key: string, project: string, day: string, out: number, extra = {}) =>
  itemize({ key, project, source: "code", days: { [day]: { "claude-opus-5-5": tok(out) } }, ...extra }, periods);

test("a period's fee splits by usage, by party, unassigned left out", () => {
  const items = [item("a", "work", "2026-09-10", 3_000_000), item("b", "mine", "2026-09-11", 1_000_000), item("c", "none", "2026-09-12", 5_000_000)];
  const [sep] = splitPeriods(items, periods, { projects: ["work", "mine"], fee: 200, partyOf: (p) => (p === "work" ? "co" : "me"), restParty: "co" });
  assert.equal(Math.round(sep.shares.co), 150);
  assert.equal(Math.round(sep.shares.me), 50);
  assert.equal(Math.round(sep.byProject.none.usd), 100);
});

test("a split item counts in each project by its fraction; a fixed share wins", () => {
  const split = normalSplit({ work: 1, mine: 1 }, (k) => (["work", "mine"].includes(k) ? k : undefined))!;
  const items = [{ ...item("a", "work", "2026-09-10", 1_000_000), split }];
  const o = { projects: ["work", "mine"], fee: 100, partyOf: (p: string) => (p === "work" ? "co" : "me"), restParty: "co" };
  const [sep] = splitPeriods(items, periods, o);
  assert.equal(Math.round(sep.shares.me), 50);
  const [fixed] = splitPeriods(items, periods, { ...o, fixed: { "2026-09-05": { party: "me", amount: 20 } } });
  assert.equal(fixed.shares.me, 20);
  assert.equal(Math.round(fixed.shares.co), 80);
  const { balance } = ledgerFor(splitPeriods(items, periods, o), "me", [{ id: "p", date: "2026-09-20", amount: 10 }], (s) => s.label);
  assert.equal(balance, 50 - 10);
});

test("nothing assigned: the whole fee is the plan payer's", () => {
  const [sep] = splitPeriods([item("c", "none", "2026-09-12", 1000)], periods, { projects: ["work"], fee: 200, partyOf: () => "co", restParty: "co" });
  assert.equal(sep.shares.co, 200);
});

test("transcript lines: one message counted once, fast mode doubled", () => {
  const acc = newSession("s");
  const seen = new Set<string>();
  const line = (id: string, speed?: string) =>
    JSON.stringify({ type: "assistant", cwd: "/x", timestamp: "2026-09-10T10:00:00Z", message: { id, model: "claude-opus-5-5", usage: { output_tokens: 1000, speed } } });
  takeLine(acc, JSON.stringify({ type: "user", cwd: "/x", message: { content: "Fix the build" } }), seen);
  takeLine(acc, line("m1"), seen);
  takeLine(acc, line("m1"), seen);
  takeLine(acc, line("m2", "fast"), seen);
  finishSession(acc);
  assert.equal(acc.msgs, 2);
  assert.equal(acc.title, "Fix the build");
  const day = Object.values(acc.days)[0]["claude-opus-5-5"];
  assert.equal(day.out, 3000);
  assert.equal(costOf("claude-opus-5-5", tokOfUsage({ output_tokens: 1_000_000 })), 20);
});
