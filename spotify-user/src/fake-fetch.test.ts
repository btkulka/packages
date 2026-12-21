// The fake fetch every test here runs against: canned replies by order or by route, every request recorded.
// Nothing talks to Spotify. It's a .test file so neither build ships it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FetchLike, FetchLikeInit } from "@btkulka/http-kit";

export type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

export interface FakeCall {
  url: string;
  host: string;
  /** The path without its query, e.g. /v1/me/playlists */
  pathname: string;
  query: Record<string, string>;
  method: string;
  headers: Record<string, string>;
  /** A JSON body parsed, a form body as an object, or undefined. */
  body: unknown;
  init: FetchLikeInit;
}

/** Replies in order (the last repeats), or a function choosing one per call. */
export function fakeFetch(replies: Reply[] | ((call: FakeCall, index: number) => Reply)) {
  const calls: FakeCall[] = [];
  const fetch: FetchLike = (url, init = {}) => {
    const u = new URL(url);
    const headers = init.headers ?? {};
    const isForm = /x-www-form-urlencoded/.test(headers["Content-Type"] ?? "");
    const call: FakeCall = {
      url,
      host: u.host,
      pathname: u.pathname,
      query: Object.fromEntries(u.searchParams),
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : isForm ? Object.fromEntries(new URLSearchParams(init.body)) : JSON.parse(init.body),
      init,
    };
    calls.push(call);
    const r = typeof replies === "function" ? replies(call, calls.length - 1) : replies[Math.min(calls.length - 1, replies.length - 1)]!;
    if (r instanceof Error) return Promise.reject(r);
    const h = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const text = r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: (n: string) => h.get(n.toLowerCase()) ?? null }, text: async () => text });
  };
  return { fetch, calls };
}

export const ok = (body: unknown = {}, status = 200, headers?: Record<string, string>): Reply => ({ status, body, headers });
export const apiError = (status: number, message: string, headers?: Record<string, string>, reason?: string): Reply => ({
  status,
  body: { error: { status, message, ...(reason ? { reason } : {}) } },
  headers,
});

test("fakeFetch records a JSON body and a form body", async () => {
  const { fetch, calls } = fakeFetch([ok({ a: 1 })]);
  await fetch("https://api.spotify.com/v1/x?y=1", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"b":2}' });
  await fetch("https://accounts.spotify.com/api/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "c=3" });
  assert.deepEqual(calls[0]!.body, { b: 2 });
  assert.deepEqual(calls[0]!.query, { y: "1" });
  assert.deepEqual(calls[1]!.body, { c: "3" });
});
