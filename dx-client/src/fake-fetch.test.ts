// The fake fetch every test here runs against: canned replies in order, every request recorded.
// Nothing talks to DX. It's a .test file so neither build ships it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createDxClient, type DxClientOptions, type FetchLike, type FetchLikeInit } from "./index.js";

export type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

export interface FakeCall {
  url: string;
  /** The path and query, without https://api.getdx.com */
  path: string;
  /** The path without its query: `/teams.list`. */
  pathname: string;
  /** The query as an object (a repeated name keeps its last value). */
  query: Record<string, string>;
  method: string;
  headers: Record<string, string>;
  /** A JSON body, parsed; undefined when none was sent. */
  json: unknown;
  init: FetchLikeInit;
}

/** Replies in order; the last reply repeats. */
export function fakeFetch(replies: Reply[]) {
  const calls: FakeCall[] = [];
  let i = 0;
  const fetch: FetchLike = (url, init = {}) => {
    const path = url.replace(/^https:\/\/api\.getdx\.com/, "");
    const [pathname, qs = ""] = path.split("?");
    calls.push({
      url,
      path,
      pathname: pathname!,
      query: Object.fromEntries(new URLSearchParams(qs)),
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      json: init.body === undefined ? undefined : JSON.parse(init.body),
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

/** A 200 with `ok: true` and these fields. */
export const ok = (body: Record<string, unknown> = {}): Reply => ({ status: 200, body: { ok: true, ...body } });
/** DX's error body, `{ ok: false, error, error_details? }`, with this status (DX can use 200). */
export const failure = (status: number, error: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>): Reply => ({
  status,
  body: { ok: false, error, ...extra },
  headers,
});

/** A client on the fake, no backoff unless the test says otherwise. */
export const testClient = (fetch: FetchLike, extra: Partial<DxClientOptions> = {}) => createDxClient({ token: "dx_test", fetch, baseDelayMs: 0, ...extra });

/** A snapshot; `over` replaces any field. */
export const snapshot = (id: string, scheduledFor: string, over: Record<string, unknown> = {}) => ({
  id,
  account_id: "acct",
  scheduled_for: scheduledFor,
  completed_at: `${scheduledFor}T14:00:00.000Z`,
  completed_count: 4,
  total_count: 6,
  last_result_change_at: `${scheduledFor}T14:00:00.000Z`,
  deleted_at: null,
  ...over,
});

/** The docs' example answer for snapshots.dxiScores. */
export const dxiAnswer = () => ({
  filters: {
    snapshot: { id: "MjUyNbaY", scheduled_for: "2026-08-02", completed_at: "2026-08-16T14:00:00.000Z", completed_count: 4, total_count: 6 },
    teams: [],
    snapshot_teams: [],
    groups: [],
    branches: [],
    attribute_groups: [],
  },
  results: [
    {
      is_five_point_scale: true,
      score: 75,
      hidden: false,
      drivers: [
        {
          id: "MTQ2",
          name: "Ease of release",
          prompt: "How easy is it to release?",
          target_role: "dev",
          benchmark: { name: "All companies", p_50: 58, p_75: 71, p_90: 83, year: 2026 },
          score: 75,
        },
      ],
    },
  ],
});

test("the fake fetch replays its replies in order, repeats the last, and records each request", async () => {
  const { fetch, calls } = fakeFetch([ok({ n: 1 }), failure(404, "not_found")]);
  const a = await fetch("https://api.getdx.com/x.y?a=1&b=2", { method: "POST", body: '{"c":3}' });
  const b = await fetch("https://api.getdx.com/x.y");
  const c = await fetch("https://api.getdx.com/x.y");
  assert.deepEqual(JSON.parse(await a.text()), { ok: true, n: 1 });
  assert.equal(b.status, 404);
  assert.equal(c.status, 404);
  assert.equal(calls[0]!.pathname, "/x.y");
  assert.deepEqual(calls[0]!.query, { a: "1", b: "2" });
  assert.equal(calls[0]!.method, "POST");
  assert.deepEqual(calls[0]!.json, { c: 3 });
  assert.equal(calls[1]!.json, undefined);
});
