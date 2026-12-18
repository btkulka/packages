import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeFetch, form, ok, task, testClient } from "./fake-fetch.test.js";
import { createTodoistCopy, dropTask, projectOrder, sectionOrder, syncCopy, taskFamily, type TodoistTask } from "./index.js";

test("a copy: everything first, then only what changed, done and deleted tasks leaving it", async () => {
  const { fetch, calls } = fakeFetch([
    ok({ sync_token: "s1", full_sync: true, items: [task("1"), task("2")], projects: [{ id: "p1", name: "Inbox", inbox_project: true }], labels: [{ id: "l1", name: "phone" }] }),
    ok({ sync_token: "s2", items: [task("1", { checked: true }), task("3"), task("2", { content: "Edited" })], projects: [{ id: "p2", name: "Old", is_archived: true }] }),
    ok({ sync_token: "s3", full_sync: true, items: [task("9")] }),
  ]);
  const client = testClient(fetch);
  const copy = createTodoistCopy();
  await syncCopy(client, copy);
  assert.equal(copy.syncToken, "s1");
  assert.deepEqual([...copy.items.keys()], ["1", "2"]);
  assert.equal(copy.labels.get("l1")?.name, "phone");

  await syncCopy(client, copy);
  assert.equal(form(calls[1]!).sync_token, "s1");
  assert.deepEqual([...copy.items.keys()].sort(), ["2", "3"]);
  assert.equal(copy.items.get("2")?.content, "Edited");
  assert.equal(copy.projects.has("p2"), false);

  // A full sync (the token was too old) replaces what it carries.
  await syncCopy(client, copy);
  assert.deepEqual([...copy.items.keys()], ["9"]);
  assert.equal(copy.projects.has("p1"), true, "projects weren't in that answer, so they stay");

  copy.reset();
  assert.equal(copy.syncToken, "*");
  assert.equal(copy.items.size, 0);
});

test("syncs on one copy go one at a time, in order; `after` runs only when every command went through", async () => {
  const order: string[] = [];
  let n = 0;
  const fetch = async (_url: string, init?: { body?: string }) => {
    const mine = ++n;
    order.push(`start ${mine} ${new URLSearchParams(init?.body ?? "").get("sync_token")}`);
    await new Promise((r) => setTimeout(r, mine === 1 ? 20 : 1));
    order.push(`end ${mine}`);
    const body = mine === 3 ? { sync_token: `s${mine}`, sync_status: { "uuid-1": { error: "no" } } } : { sync_token: `s${mine}` };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  const client = testClient(fetch);
  const copy = createTodoistCopy();
  const afters: string[] = [];
  await Promise.all([
    syncCopy(client, copy, { after: () => afters.push("a") }),
    syncCopy(client, copy, { after: () => afters.push("b") }),
  ]);
  assert.deepEqual(order, ["start 1 *", "end 1", "start 2 s1", "end 2"]);
  const r = await syncCopy(client, copy, { commands: [{ type: "item_close", args: { id: "1" } }], after: () => afters.push("c") });
  assert.ok(r.refused);
  assert.deepEqual(afters, ["a", "b"]);
  const failed = copy.inTurn(async () => {
    throw new Error("boom");
  });
  await assert.rejects(failed, /boom/);
  assert.equal(await copy.inTurn(async () => "still goes"), "still goes");
});

test("dropTask takes a closed task and its subtasks out, unless the answer carried it", () => {
  const copy = createTodoistCopy();
  for (const t of [task("1"), task("2", { parent_id: "1" }), task("3", { parent_id: "2" }), task("4")]) copy.items.set(t.id, t as TodoistTask);
  dropTask(copy, { items: [task("1") as TodoistTask] }, "1");
  assert.equal(copy.items.size, 4);
  dropTask(copy, {}, "1");
  assert.deepEqual([...copy.items.keys()], ["4"]);
});

test("taskFamily: the task, then each task under it after the one it's under, siblings by child_order", () => {
  const items = [task("c2", { parent_id: "r", child_order: 2 }), task("r"), task("c1", { parent_id: "r", child_order: 1 }), task("g", { parent_id: "c1" }), task("other")] as TodoistTask[];
  assert.deepEqual(
    taskFamily(items, "r").map((t) => t.id),
    ["r", "c1", "c2", "g"],
  );
  assert.deepEqual(taskFamily(new Map(items.map((t) => [t.id, t])), "nope"), []);
});

test("projectOrder and sectionOrder: Todoist's order, then order_key", () => {
  const ps = [
    { id: "b", name: "B", child_order: 1, order_key: "b" },
    { id: "a", name: "A", child_order: 1, order_key: "a" },
    { id: "z", name: "Z", child_order: 0 },
  ];
  assert.deepEqual(
    ps.sort(projectOrder).map((p) => p.id),
    ["z", "a", "b"],
  );
  const ss = [
    { id: "2", name: "", project_id: "p", section_order: 2 },
    { id: "1", name: "", project_id: "p", section_order: 1 },
  ];
  assert.deepEqual(
    ss.sort(sectionOrder).map((s) => s.id),
    ["1", "2"],
  );
});
