import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { test } from "node:test";
import { benhausConflictNotice, syncHandler, syncRoutes, type RouterLike } from "./routes.js";
import type { DataSync, SyncStatus } from "./sync.js";

const status = { app: "habits", machine: "zagreus", verdict: "same" } as unknown as SyncStatus;
const fakeSync = (calls: string[]) =>
  ({
    status: () => status,
    resolve: (keep: "local" | "remote") => (calls.push(keep), { action: keep === "local" ? "pushed" : "restart", status }),
  }) as unknown as DataSync<never>;

const req = (method: string, url: string, body?: string) => Object.assign(Readable.from(body ? [body] : []), { method, url }) as unknown as IncomingMessage;
function res() {
  const r = { status: 0, body: undefined as unknown, headersSent: false };
  const out = {
    writeHead: (s: number) => ((r.status = s), (r.headersSent = true), out),
    end: (t: string) => void (r.body = JSON.parse(t)),
    get headersSent() {
      return r.headersSent;
    },
  };
  return { r, out: out as unknown as ServerResponse };
}

test("syncHandler: status, resolve, its checks, and false for other paths", async () => {
  const calls: string[] = [];
  const h = syncHandler({ sync: fakeSync(calls), db: () => ({}) as never, enabled: true });
  let x = res();
  assert.equal(await h(req("GET", "/api/sync?x=1"), x.out), true);
  assert.deepEqual(x.r.body, { enabled: true, ...status });
  x = res();
  assert.equal(await h(req("POST", "/api/sync/resolve", '{"keep":"remote"}'), x.out), true);
  assert.deepEqual(x.r.body, { restart: true, status });
  x = res();
  await h(req("POST", "/api/sync/resolve", '{"keep":"both"}'), x.out);
  assert.equal(x.r.status, 400);
  assert.deepEqual(calls, ["remote"]);
  assert.equal(await h(req("GET", "/api/items"), res().out), false);

  const off = syncHandler({ sync: fakeSync(calls), db: {} as never, enabled: false, offMessage: "Sync is off (HABITS_DB)." });
  x = res();
  await off(req("GET", "/api/sync"), x.out);
  assert.deepEqual(x.r.body, { enabled: false });
  x = res();
  await off(req("POST", "/api/sync/resolve", '{"keep":"local"}'), x.out);
  assert.equal(x.r.status, 409);
  assert.deepEqual(x.r.body, { error: "Sync is off (HABITS_DB)." });
});

test("syncRoutes mounts the same on a router", async () => {
  const routes = new Map<string, Parameters<RouterLike["add"]>[2]>();
  const calls: string[] = [];
  syncRoutes({ add: (m, p, h) => void routes.set(`${m} ${p}`, h) }, { sync: fakeSync(calls), db: {} as never, enabled: true });
  assert.deepEqual([...routes.keys()], ["GET /api/sync", "POST /api/sync/resolve"]);
  const ctx = (body: unknown, out = res().out) => ({ req: req("GET", "/"), res: out, body: async <T,>() => body as T });
  assert.deepEqual(await routes.get("GET /api/sync")!(ctx({})), { enabled: true, ...status });
  assert.deepEqual(await routes.get("POST /api/sync/resolve")!(ctx({ keep: "local" })), { restart: false, status });
  const x = res();
  assert.equal(await routes.get("POST /api/sync/resolve")!(ctx({}, x.out)), undefined);
  assert.equal(x.r.status, 400);
});

test("benhausConflictNotice posts a notice that needs Ben, and never throws", async () => {
  const sent: unknown[] = [];
  const warned: string[] = [];
  benhausConflictNotice({ benhaus: { notify: async (n) => void sent.push(n) }, name: "Gourmet Guru", app: "fridge-planner", noun: "kitchen" })("Both changed.");
  assert.deepEqual(sent, [{ title: "Gourmet Guru: choose whose kitchen to keep", detail: "Both changed.", vertical: "personal", kind: "needs", open: "tool:fridge-planner" }]);
  benhausConflictNotice({ benhaus: { notify: () => Promise.reject(new Error("down")) }, name: "X", app: "x", warn: (l) => void warned.push(l) })("m");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(warned, ["couldn't tell Benhäus about the sync conflict: down"]);
});
