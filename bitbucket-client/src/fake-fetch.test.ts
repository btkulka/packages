// The fake fetch every test here runs against: canned replies in order (or picked by a function from
// the request), every request recorded. Nothing talks to Bitbucket. It's a .test file so neither build ships it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createBitbucketClient, type BitbucketClientOptions, type FetchLike, type FetchLikeInit } from "./index.js";

export type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

export interface FakeCall {
  url: string;
  /** The path after /2.0, without its query. */
  path: string;
  /** The query as an object, decoded (a repeated name keeps its last value). */
  query: Record<string, string>;
  /** The query exactly as sent. */
  rawQuery: string;
  method: string;
  headers: Record<string, string>;
  /** A JSON body parsed; undefined when none was sent. */
  json: unknown;
  init: FetchLikeInit;
}

/** Replies in order (the last one repeats), or a function that picks one per request. */
export function fakeFetch(replies: Reply[] | ((call: FakeCall) => Reply | Promise<Reply>)) {
  const calls: FakeCall[] = [];
  let i = 0;
  const fetch: FetchLike = async (url, init = {}) => {
    const u = new URL(url);
    const call: FakeCall = {
      url,
      path: u.pathname.replace(/^\/2\.0/, ""),
      query: Object.fromEntries(u.searchParams),
      rawQuery: u.search.replace(/^\?/, ""),
      method: init.method ?? "GET",
      headers: init.headers ?? {},
      json: init.body === undefined ? undefined : JSON.parse(init.body),
      init,
    };
    calls.push(call);
    const r = typeof replies === "function" ? await replies(call) : replies[Math.min(i++, replies.length - 1)]!;
    if (r instanceof Error) throw r;
    const h = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const text = r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      headers: { get: (n: string) => h.get(n.toLowerCase()) ?? null },
      text: async () => text,
    };
  };
  return { fetch, calls };
}

export const API = "https://api.bitbucket.org/2.0";
export const ME_UUID = "{0f0e0d0c-aaaa-bbbb-cccc-111122223333}";

/** A 200 with this body. */
export const ok = (body: unknown = {}, status = 200): Reply => ({ status, body });
/** Bitbucket's error body: `{ type: "error", error: { message, detail? } }`. */
export const failure = (status: number, message: string, detail?: string, headers?: Record<string, string>): Reply => ({
  status,
  body: { type: "error", error: detail === undefined ? { message } : { message, detail } },
  headers,
});
/** One page of values; `next` when there's another. */
export const page = (values: unknown[], next?: string): Reply => ok({ pagelen: values.length, size: values.length, page: 1, values, ...(next ? { next } : {}) });

export const ME = {
  type: "user",
  uuid: ME_UUID,
  account_id: "557058:ben",
  display_name: "Ben Kulka",
  nickname: "btkulka",
  links: { avatar: { href: "https://avatar.example/ben.png" }, html: { href: "https://bitbucket.org/%7B0f0e0d0c%7D/" } },
};

export const repo = (fullName: string, updated = "2026-11-20T10:00:00.000000+00:00") => ({
  type: "repository",
  full_name: fullName,
  name: fullName.split("/")[1],
  slug: fullName.split("/")[1],
  updated_on: updated,
  links: { html: { href: `https://bitbucket.org/${fullName}` } },
});

/** A pull request where `me` is a reviewer who hasn't voted, unless `over` says otherwise. */
export const pr = (repoName: string, id: number, over: Record<string, unknown> = {}) => ({
  type: "pullrequest",
  id,
  title: `PR ${id} in ${repoName}`,
  state: "OPEN",
  draft: false,
  author: { uuid: "{someone-else}", display_name: "Someone" },
  source: { branch: { name: `feature/${id}` }, repository: { full_name: repoName } },
  destination: { branch: { name: "main" }, repository: { full_name: repoName } },
  links: { html: { href: `https://bitbucket.org/${repoName}/pull-requests/${id}` } },
  created_on: "2026-11-18T10:00:00.000000+00:00",
  updated_on: "2026-11-20T10:00:00.000000+00:00",
  reviewers: [{ uuid: ME_UUID, display_name: "Ben Kulka" }],
  participants: [{ user: { uuid: ME_UUID }, role: "REVIEWER", approved: false, state: null }],
  ...over,
});

/** A client on the fake, no backoff unless the test says otherwise. */
export const testClient = (fetch: FetchLike, extra: Partial<BitbucketClientOptions> = {}) =>
  createBitbucketClient({ email: "ben@example.com", token: "tok", fetch, baseDelayMs: 0, ...extra });

test("the fake fetch replays its replies in order, repeats the last, and records each request", async () => {
  const { fetch, calls } = fakeFetch([ok({ n: 1 }), failure(400, "nope")]);
  const a = await fetch(`${API}/user?y=1&q=a%20%3D%20%22b%22`, { method: "POST", body: '{"x":1}' });
  const b = await fetch(`${API}/x`);
  const c = await fetch(`${API}/x`);
  assert.deepEqual(JSON.parse(await a.text()), { n: 1 });
  assert.equal(b.status, 400);
  assert.equal(c.status, 400);
  assert.equal(calls[0]!.path, "/user");
  assert.deepEqual(calls[0]!.query, { y: "1", q: 'a = "b"' });
  assert.equal(calls[0]!.rawQuery, "y=1&q=a%20%3D%20%22b%22");
  assert.equal(calls[0]!.method, "POST");
  assert.deepEqual(calls[0]!.json, { x: 1 });
  assert.equal(calls[1]!.method, "GET");
  assert.equal(calls[1]!.json, undefined);

  const routed = fakeFetch((c) => (c.path === "/a" ? ok({ a: true }) : ok({ other: true })));
  assert.deepEqual(JSON.parse(await (await routed.fetch(`${API}/b`)).text()), { other: true });
  assert.deepEqual(JSON.parse(await (await routed.fetch(`${API}/a`)).text()), { a: true });
});
