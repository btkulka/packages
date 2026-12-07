// The fake fetch every test here runs against: canned replies in order, every request recorded.
// Nothing talks to GitHub. It's a .test file so neither build ships it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createGitHubClient, type FetchLike, type FetchLikeInit, type GitHubClientOptions } from "./index.js";

export type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

export interface FakeCall {
  url: string;
  /** The path and query, without https://api.github.com */
  path: string;
  /** The path without its query. */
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
    const path = url.replace(/^https:\/\/api\.github\.com/, "");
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

/** A 200 (or another status) with this body and headers. */
export const ok = (body: unknown = {}, headers?: Record<string, string>, status = 200): Reply => ({ status, body, headers });
/** GitHub's error body: `{ message, documentation_url, errors? }`. */
export const failure = (status: number, message: string, headers?: Record<string, string>, extra: Record<string, unknown> = {}): Reply => ({
  status,
  body: { message, documentation_url: "https://docs.github.com/rest", ...extra },
  headers,
});

/** A client on the fake, no backoff unless the test says otherwise. */
export const testClient = (fetch: FetchLike, extra: Partial<GitHubClientOptions> = {}) =>
  createGitHubClient({ token: "ghp_test", fetch, baseDelayMs: 0, ...extra });

/** An issue as search sends it; `over` replaces any field. */
export const issue = (number: number, over: Record<string, unknown> = {}) => ({
  id: 1000 + number,
  node_id: `I_${number}`,
  number,
  title: `Issue ${number}`,
  state: "open",
  html_url: `https://github.com/acme/app/pull/${number}`,
  url: `https://api.github.com/repos/acme/app/issues/${number}`,
  repository_url: "https://api.github.com/repos/acme/app",
  user: { login: "octo", id: 1, avatar_url: "https://avatars.githubusercontent.com/u/1", html_url: "https://github.com/octo" },
  labels: [],
  comments: 0,
  created_at: "2026-11-20T10:00:00Z",
  updated_at: "2026-11-24T10:00:00Z",
  closed_at: null,
  ...over,
});

/** A notification thread; `over` replaces any field. */
export const thread = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  unread: true,
  reason: "review_requested",
  updated_at: "2026-11-24T10:00:00Z",
  last_read_at: null,
  subject: { title: `Thread ${id}`, url: null, latest_comment_url: null, type: "PullRequest" },
  repository: { id: 9, name: "app", full_name: "acme/app", html_url: "https://github.com/acme/app", private: true, owner: { login: "acme", id: 2, avatar_url: "", html_url: "" } },
  url: `https://api.github.com/notifications/threads/${id}`,
  subscription_url: `https://api.github.com/notifications/threads/${id}/subscription`,
  ...over,
});

test("the fake fetch replays its replies in order, repeats the last, and records each request", async () => {
  const { fetch, calls } = fakeFetch([ok({ n: 1 }), failure(404, "Not Found")]);
  const a = await fetch("https://api.github.com/x?y=1&z=2", { method: "POST", body: '{"a":1}' });
  const b = await fetch("https://api.github.com/x");
  const c = await fetch("https://api.github.com/x");
  assert.deepEqual(JSON.parse(await a.text()), { n: 1 });
  assert.equal(b.status, 404);
  assert.equal(c.status, 404);
  assert.equal(calls[0]!.pathname, "/x");
  assert.deepEqual(calls[0]!.query, { y: "1", z: "2" });
  assert.equal(calls[0]!.method, "POST");
  assert.deepEqual(calls[0]!.json, { a: 1 });
  assert.equal(calls[1]!.method, "GET");
  assert.equal(calls[1]!.json, undefined);
});
