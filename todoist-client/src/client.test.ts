import assert from "node:assert/strict";
import { test } from "node:test";
import { failure, fakeFetch, form, ok, task, testClient } from "./fake-fetch.test.js";
import { createTodoistClient, isTodoistError, TodoistAuthError, TodoistCommandError, TodoistError } from "./index.js";

test("sync: Bearer token, a form body with the token and resources, everything the first time", async () => {
  const { fetch, calls } = fakeFetch([ok({ sync_token: "s1", full_sync: true, items: [task("1")] })]);
  const r = await testClient(fetch).sync();
  assert.equal(calls[0]!.method, "POST");
  assert.equal(calls[0]!.url, "https://api.todoist.com/api/v1/sync");
  assert.equal(calls[0]!.headers.Authorization, "Bearer tok");
  assert.equal(calls[0]!.headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.deepEqual(form(calls[0]!), { sync_token: "*", resource_types: '["items","projects","sections","labels"]' });
  assert.equal(r.syncToken, "s1");
  assert.equal(r.fullSync, true);
  assert.equal(r.reply.items?.[0]?.id, "1");
  assert.deepEqual(r.results, []);
  assert.equal(r.refused, undefined);
});

test("sync with commands: uuids made, each command's result, temp ids mapped, a refusal kept (not thrown)", async () => {
  const { fetch, calls } = fakeFetch([
    ok({
      sync_token: "s2",
      sync_status: { "uuid-1": "ok", "uuid-2": { error: "Item not found", error_tag: "ITEM_NOT_FOUND", http_code: 404, error_extra: { explanation: "No such task" } } },
      temp_id_mapping: { t1: "777" },
    }),
  ]);
  const r = await testClient(fetch).sync({
    syncToken: "s1",
    commands: [
      { type: "item_add", temp_id: "t1", args: { content: "x" } },
      { type: "item_close", args: { id: "9" } },
    ],
  });
  const sent = JSON.parse(form(calls[0]!).commands!);
  assert.deepEqual(
    sent.map((c: { uuid: string; type: string }) => [c.uuid, c.type]),
    [
      ["uuid-1", "item_add"],
      ["uuid-2", "item_close"],
    ],
  );
  assert.equal(form(calls[0]!).sync_token, "s1");
  assert.equal(r.results[0]!.ok, true);
  assert.equal(r.results[0]!.id, "777");
  assert.equal(r.results[1]!.ok, false);
  assert.ok(r.refused instanceof TodoistCommandError);
  assert.equal(r.refused.status, 404);
  assert.equal(r.refused.why, "No such task");
  assert.equal(r.refused.errorTag, "ITEM_NOT_FOUND");
  assert.equal(r.refused.command.type, "item_close");
  assert.deepEqual(r.tempIdMapping, { t1: "777" });
});

test("commands: no resources read, the refusal thrown unless asked not to; a caller's uuid kept", async () => {
  const refused = ok({ sync_status: { mine: { error: "Invalid date format", http_code: 400 } } });
  const { fetch, calls } = fakeFetch([refused]);
  const c = testClient(fetch);
  const err = await c.commands([{ type: "item_update", uuid: "mine", args: { id: "1", due: { string: "blurgh" } } }]).catch((e: unknown) => e);
  assert.ok(err instanceof TodoistCommandError);
  assert.equal(err.status, 400);
  assert.equal(err.why, "Invalid date format");
  assert.equal(form(calls[0]!).resource_types, undefined);
  const r = await c.commands([{ type: "item_update", uuid: "mine", args: {} }], { throwOnRefusal: false });
  assert.equal(r.refused?.why, "Invalid date format");
});

test("a command with no status (Todoist saw its uuid before, on a retry) counts as done", async () => {
  const { fetch } = fakeFetch([ok({ sync_status: {} })]);
  const r = await testClient(fetch).commands([{ type: "item_close", args: { id: "1" } }]);
  assert.equal(r.results[0]!.ok, true);
});

test("quickAdd: JSON body with the words tidied, the options named as Todoist names them, the task back", async () => {
  const { fetch, calls } = fakeFetch([ok(task("5", { content: "Call mum" }))]);
  const t = await testClient(fetch).quickAdd("  Call  mum\ntomorrow 5pm #Home ", { note: "about Xmas", autoReminder: true, meta: true });
  assert.equal(t.id, "5");
  assert.equal(calls[0]!.pathname, "/tasks/quick");
  assert.equal(calls[0]!.headers["Content-Type"], "application/json");
  assert.deepEqual(calls[0]!.json, { text: "Call mum tomorrow 5pm #Home", note: "about Xmas", auto_reminder: true, meta: true });
  await assert.rejects(testClient(fetch).quickAdd("   "), /needs words/);
});

test("quickAdd is tried once (it isn't idempotent); a sync is retried on a 5xx", async () => {
  const a = fakeFetch([failure(502, "Bad Gateway"), ok(task("1"))]);
  await assert.rejects(testClient(a.fetch).quickAdd("x"), TodoistError);
  assert.equal(a.calls.length, 1);
  const b = fakeFetch([failure(502, "Bad Gateway"), ok({ sync_token: "s" })]);
  const r = await testClient(b.fetch).sync();
  assert.equal(r.syncToken, "s");
  assert.equal(b.calls.length, 2);
});

test("a 429 waits out Retry-After and goes again", async () => {
  const { fetch, calls } = fakeFetch([failure(429, "Too many requests", {}, { "Retry-After": "0" }), ok({ completed_count: 3 })]);
  const s = await testClient(fetch).productivityStats();
  assert.equal(s.completed_count, 3);
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.pathname, "/tasks/completed/stats");
});

test("errors: Todoist's reason and tag; 401 and 403 are TodoistAuthError; no token fails before any request", async () => {
  const { fetch, calls } = fakeFetch([failure(400, "Invalid argument value", { error_tag: "INVALID_ARGUMENT_VALUE", error_code: 20 })]);
  const err = await testClient(fetch).request("GET", "/tasks").catch((e: unknown) => e);
  assert.ok(isTodoistError(err, 400));
  assert.equal(err.why, "Invalid argument value");
  assert.equal(err.errorTag, "INVALID_ARGUMENT_VALUE");
  assert.equal(err.errorCode, 20);
  assert.match(err.message, /Todoist GET \/tasks failed \(400\): Invalid argument value/);

  const denied = fakeFetch([failure(401, "Unauthorized")]);
  assert.ok((await testClient(denied.fetch).user().catch((e: unknown) => e)) instanceof TodoistAuthError);

  const none = fakeFetch([ok()]);
  for (const token of ["", "  ", null, undefined]) {
    const e = await createTodoistClient({ token, fetch: none.fetch }).sync().catch((x: unknown) => x);
    assert.ok(e instanceof TodoistAuthError);
    assert.equal(e.status, 0);
  }
  assert.equal(none.calls.length + calls.length, 1);
});

test("a dropped connection after the attempts run out is a TodoistError of kind network", async () => {
  const { fetch } = fakeFetch([new Error("ECONNRESET")]);
  const err = await testClient(fetch, { attempts: 2 }).user().catch((e: unknown) => e);
  assert.ok(err instanceof TodoistError);
  assert.equal(err.kind, "network");
  assert.equal(err.status, 0);
});

test("comments: every page, deleted ones left out, by task or by project", async () => {
  const { fetch, calls } = fakeFetch([
    ok({ results: [{ id: "c1", content: "a" }, { id: "c2", is_deleted: true }], next_cursor: "n2" }),
    ok({ results: [{ id: "c3", content: "b" }], next_cursor: null }),
    ok({ results: [{ id: "c4" }] }),
  ]);
  const c = testClient(fetch);
  const got = await c.comments("42");
  assert.deepEqual(
    got.map((x) => x.id),
    ["c1", "c3"],
  );
  assert.deepEqual(calls[0]!.query, { task_id: "42", limit: "200" });
  assert.deepEqual(calls[1]!.query, { task_id: "42", limit: "200", cursor: "n2" });
  await c.comments(undefined, { projectId: "p9" });
  assert.deepEqual(calls[2]!.query, { project_id: "p9", limit: "200" });
  await assert.rejects(c.comments(""), /task id or a projectId/);
});

test("request: JSON body, a query, POST tried once, other hosts refused", async () => {
  const { fetch, calls } = fakeFetch([ok({ id: "s" }), ok([])]);
  const c = testClient(fetch);
  await c.request("post", "sections", { name: "Later", project_id: "p" });
  assert.equal(calls[0]!.method, "POST");
  assert.equal(calls[0]!.pathname, "/sections");
  assert.deepEqual(calls[0]!.json, { name: "Later", project_id: "p" });
  await c.request("GET", "/tasks", undefined, { query: { project_id: "p", label: undefined } });
  assert.deepEqual(calls[1]!.query, { project_id: "p" });
  await assert.rejects(c.request("GET", "https://evil.test/x"), /isn't under/);
});
