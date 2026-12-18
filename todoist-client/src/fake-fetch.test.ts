// The fake fetch every test here runs against: canned replies in order, every request recorded.
// Nothing talks to Todoist. It's a .test file so neither build ships it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createTodoistClient, type FetchLike, type FetchLikeInit, type TodoistClientOptions } from "./index.js";

export type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

export interface FakeCall {
  url: string;
  /** The path and query, without https://api.todoist.com/api/v1 */
  path: string;
  /** The path without its query. */
  pathname: string;
  /** The query as an object (a repeated name keeps its last value). */
  query: Record<string, string>;
  method: string;
  headers: Record<string, string>;
  /** A JSON body, parsed; undefined when none was sent or it wasn't JSON. */
  json: unknown;
  init: FetchLikeInit;
}

const parse = (body: string | undefined): unknown => {
  try {
    return body === undefined ? undefined : JSON.parse(body);
  } catch {
    return undefined;
  }
};

/** Replies in order; the last reply repeats. */
export function fakeFetch(replies: Reply[]) {
  const calls: FakeCall[] = [];
  let i = 0;
  const fetch: FetchLike = (url, init = {}) => {
    const path = url.replace(/^https:\/\/api\.todoist\.com\/api\/v1/, "");
    const [pathname, qs = ""] = path.split("?");
    calls.push({
      url,
      path,
      pathname: pathname!,
      query: Object.fromEntries(new URLSearchParams(qs)),
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      json: parse(init.body),
      init,
    });
    const r = replies[Math.min(i++, replies.length - 1)]!;
    if (r instanceof Error) return Promise.reject(r);
    const h = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const text = r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return Promise.resolve({
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      headers: { get: (n: string) => h.get(n.toLowerCase()) ?? null },
      text: async () => text,
    });
  };
  return { fetch, calls };
}

/** A 200 (or another status) with this body and headers. */
export const ok = (body: unknown = {}, headers?: Record<string, string>, status = 200): Reply => ({ status, body, headers });

/** A form body (a sync), parsed. */
export const form = (c: FakeCall): Record<string, string> => Object.fromEntries(new URLSearchParams(c.init.body ?? ""));

/** Todoist's error body. */
export const failure = (status: number, error: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>): Reply => ({
  status,
  body: { error, error_code: 0, error_tag: "SOME_TAG", http_code: status, ...extra },
  headers,
});

/** Counting uuids, so tests know them. */
export const uuids = () => {
  let n = 0;
  return () => `uuid-${++n}`;
};

/** A client on the fake, no backoff, uuids counted. */
export const testClient = (fetch: FetchLike, extra: Partial<TodoistClientOptions> = {}) =>
  createTodoistClient({ token: "tok", fetch, baseDelayMs: 0, uuid: uuids(), ...extra });

/** A task as Todoist sends it; `over` replaces any field. */
export const task = (id: string, over: Record<string, unknown> = {}) => ({ id, content: `Task ${id}`, project_id: "p1", priority: 1, labels: [], ...over });

test("the fake fetch replays its replies in order, repeats the last, and records each request", async () => {
  const { fetch, calls } = fakeFetch([ok({ n: 1 }), failure(404, "Not Found")]);
  const a = await fetch("https://api.todoist.com/api/v1/x?y=1", { method: "POST", body: '{"a":1}' });
  const b = await fetch("https://api.todoist.com/api/v1/x");
  assert.deepEqual(JSON.parse(await a.text()), { n: 1 });
  assert.equal(b.status, 404);
  assert.equal(calls[0]!.pathname, "/x");
  assert.deepEqual(calls[0]!.query, { y: "1" });
  assert.equal(calls[1]!.method, "GET");
});
