// The fake fetch every test here runs against: canned replies in order (or picked by a function from
// the request), every request recorded. Nothing talks to Jira. It's a .test file so neither build ships it.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createJiraClient, type FetchLike, type FetchLikeInit, type JiraClientOptions } from "./index.js";

export type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

export interface FakeCall {
  url: string;
  host: string;
  /** The path without its query. */
  pathname: string;
  /** The query as an object (a repeated name keeps its last value). */
  query: Record<string, string>;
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
      host: u.host,
      pathname: u.pathname,
      query: Object.fromEntries(u.searchParams),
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

export const SITE = "acme.atlassian.net";
export const CLOUD_ID = "11111111-2222-3333-4444-555555555555";
export const SITE_API = `https://${SITE}/rest/api/3`;
export const GATEWAY_API = `https://api.atlassian.com/ex/jira/${CLOUD_ID}/rest/api/3`;

/** A 200 with this body. */
export const ok = (body: unknown = {}, status = 200): Reply => ({ status, body });
/** Jira's error body: `{ errorMessages, errors }`. */
export const failure = (status: number, errorMessages: string[] = [], errors: Record<string, string> = {}, headers?: Record<string, string>): Reply => ({
  status,
  body: { errorMessages, errors },
  headers,
});
/** What a refused sign-in on the site looks like. */
export const refused: Reply = { status: 401, body: "Client must be authenticated to access this resource." };

export const ME = {
  accountId: "5b10ac8d82e05b22cc7d4ef5",
  accountType: "atlassian",
  active: true,
  displayName: "Ben Kulka",
  emailAddress: "ben@example.com",
  avatarUrls: { "48x48": "https://avatar.example/48.png" },
  timeZone: "America/Chicago",
  locale: "en_US",
  self: `${SITE_API}/user?accountId=5b10ac8d82e05b22cc7d4ef5`,
};

/** A client on the fake on the site route (no check first), no backoff unless the test says otherwise. */
export const testClient = (fetch: FetchLike, extra: Partial<JiraClientOptions> = {}) =>
  createJiraClient({ site: SITE, email: "ben@example.com", token: "tok", fetch, baseDelayMs: 0, route: "site", ...extra });

test("the fake fetch replays its replies in order, repeats the last, and records each request", async () => {
  const { fetch, calls } = fakeFetch([ok({ n: 1 }), failure(400, ["nope"])]);
  const a = await fetch("https://x.test/a/b?y=1&z=2", { method: "POST", body: '{"jql":"x"}' });
  const b = await fetch("https://x.test/a");
  const c = await fetch("https://x.test/a");
  assert.deepEqual(JSON.parse(await a.text()), { n: 1 });
  assert.equal(b.status, 400);
  assert.equal(c.status, 400);
  assert.equal(calls[0]!.host, "x.test");
  assert.equal(calls[0]!.pathname, "/a/b");
  assert.deepEqual(calls[0]!.query, { y: "1", z: "2" });
  assert.equal(calls[0]!.method, "POST");
  assert.deepEqual(calls[0]!.json, { jql: "x" });
  assert.equal(calls[1]!.method, "GET");
  assert.equal(calls[1]!.json, undefined);

  const routed = fakeFetch((c) => (c.pathname === "/a" ? ok({ a: true }) : ok({ other: true })));
  assert.deepEqual(JSON.parse(await (await routed.fetch("https://x.test/b")).text()), { other: true });
  assert.deepEqual(JSON.parse(await (await routed.fetch("https://x.test/a")).text()), { a: true });
});
