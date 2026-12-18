import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError, createApiClient, errorText } from "./client.js";
import { defineAppConfig } from "./config.js";

interface Seen {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

const answer = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: status === 404 ? "Not Found" : "",
  headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
  text: async () => (body === undefined ? "" : JSON.stringify(body)),
});

test("a call sends JSON and reads JSON; an empty answer is null", async () => {
  const seen: Seen[] = [];
  const api = createApiClient({
    base: "/x",
    fetch: async (url, init) => {
      seen.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
      return answer(200, init?.method === "DELETE" ? undefined : { ok: 1 });
    },
  });
  assert.deepEqual(await api.post("/api/items", { name: "kale" }), { ok: 1 });
  assert.equal(await api.del("/api/items/1"), null);
  assert.equal(seen[0].url, "/x/api/items");
  assert.equal(seen[0].headers?.["content-type"], "application/json");
  assert.equal(seen[0].body, '{"name":"kale"}');
  assert.equal(seen[1].headers?.["content-type"], undefined);
});

test("the server's { error } is the message, with the status", async () => {
  const api = createApiClient({ fetch: async () => answer(409, { error: "Something changed since." }) });
  await assert.rejects(api.post("/api/undo", { batch: 3 }), (e: unknown) => e instanceof HttpError && e.status === 409 && e.message === "Something changed since." && errorText(e) === e.message);
  const bare = createApiClient({ fetch: async () => answer(404, "nope") });
  await assert.rejects(bare.get("/api/nothing", { attempts: 1 }), /Not Found/);
});

test("reads try again while nothing answers; writes run once", async () => {
  let n = 0;
  const api = createApiClient({
    baseDelayMs: 1,
    fetch: async () => {
      n++;
      if (n < 3) throw new TypeError("fetch failed");
      return answer(200, { rev: 7 });
    },
  });
  assert.deepEqual(await api.get("/api/rev"), { rev: 7 });
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(api.post("/api/items", {}), (e: unknown) => e instanceof HttpError && e.kind === "network");
  assert.equal(n, 1);
});

test("unreachableMessage names a server that isn't answering", async () => {
  const api = createApiClient({ getAttempts: 1, unreachableMessage: "Lift Planner's server isn't answering.", fetch: async () => Promise.reject(new TypeError("refused")) });
  await assert.rejects(api.get("/api/state"), (e: unknown) => e instanceof HttpError && e.kind === "network" && e.message === "Lift Planner's server isn't answering.");
});

test("a write's x-change-batch is taken once", async () => {
  const api = createApiClient({ fetch: async (_u, init) => answer(200, {}, init?.method === "GET" ? { "x-change-batch": "9" } : { "x-change-batch": "4", "x-change-label": encodeURIComponent("Logged Run") }) });
  await api.get("/api/today");
  assert.equal(api.takeChange(), null, "reads never name a change");
  await api.put("/api/checkins", { value: 1 });
  assert.deepEqual(api.takeChange(), { batch: 4, label: "Logged Run" });
  assert.equal(api.takeChange(), null);
});

test("an upload sends the bytes with their type and name", async () => {
  let seen: Seen | undefined;
  const api = createApiClient({ fetch: async (url, init) => ((seen = { url, headers: init?.headers, body: init?.body }), answer(200, { added: 2 })) });
  const bytes = new Uint8Array([1, 2, 3]);
  assert.deepEqual(await api.post("/api/import", undefined, { upload: { body: bytes, name: "Habit export.zip" } }), { added: 2 });
  assert.equal(seen?.body, bytes);
  assert.equal(seen?.headers?.["content-type"], "application/octet-stream");
  assert.equal(seen?.headers?.["x-filename"], "Habit%20export.zip");
});

test("defineAppConfig: the paths, the port, scratch copies never sync", () => {
  const root = process.platform === "win32" ? "C:\\apps\\habit-tracker" : "/apps/habit-tracker";
  const base = { root, name: "Habit Tracker", id: "habit-tracker", port: 42248, envPrefix: "HABITS", dbFile: "habits.db", argv: [] };
  const c = defineAppConfig({ ...base, env: {} });
  assert.equal(c.port, 42248);
  assert.ok(c.dbPath.endsWith(["data", "habits.db"].join(process.platform === "win32" ? "\\" : "/")));
  assert.ok(c.logPath.endsWith("habit-tracker.log"));
  assert.ok(c.backupDir.includes("daily"));
  assert.equal(c.sync, true);
  assert.equal(c.scratch, false);
  assert.equal(c.prod, false);
  assert.equal(c.flag("LOOPS"), true);

  const s = defineAppConfig({ ...base, env: { HABITS_DB: "/tmp/x.db", HABITS_LOOPS: "1" } });
  assert.equal(s.dbPath, "/tmp/x.db");
  assert.equal(s.scratch, true);
  assert.equal(s.sync, false);
  assert.equal(s.flag("LOOPS"), true);
  assert.equal(s.flag("CLAUDE"), false);

  const p = defineAppConfig({ ...base, env: { PORT: "5000", HABITS_SYNC: "1", NODE_ENV: "production" } });
  assert.equal(p.port, 5000);
  assert.equal(p.sync, true, "HABITS_SYNC=1 forces it");
  assert.equal(p.prod, true);
});
