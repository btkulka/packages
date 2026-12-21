import assert from "node:assert/strict";
import { test } from "node:test";
import { SpotifyAuthError } from "./errors.js";
import { fakeFetch, ok } from "./fake-fetch.test.js";
import { loopbackPage, signInWithLoopback } from "./loopback.js";

test("the loopback catches the redirect, checks state, exchanges the code and tells the tab", async () => {
  const { fetch, calls } = fakeFetch([ok({ access_token: "A", refresh_token: "R", expires_in: 3600, scope: "s" })]);
  let page = "";
  const token = await signInWithLoopback({
    clientId: "cid",
    port: 0,
    fetch,
    open: async (url) => {
      const u = new URL(url);
      const redirect = u.searchParams.get("redirect_uri")!;
      assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
      const res = await globalThis.fetch(`${redirect}?code=CODE&state=${u.searchParams.get("state")}`);
      page = await res.text();
    },
  });
  assert.equal(token.refreshToken, "R");
  assert.equal((calls[0]!.body as Record<string, string>).code, "CODE");
  assert.match((calls[0]!.body as Record<string, string>).redirect_uri!, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.match(page, /Signed in/);
});

test("a refusal in the browser rejects the sign-in", async () => {
  await assert.rejects(
    signInWithLoopback({
      clientId: "cid",
      port: 0,
      open: async (url) => {
        const u = new URL(url);
        await globalThis.fetch(`${u.searchParams.get("redirect_uri")}?error=access_denied&state=${u.searchParams.get("state")}`);
      },
    }),
    (e: unknown) => e instanceof SpotifyAuthError && /cancelled/.test(e.message),
  );
});

test("a busy port falls back to a free one", async () => {
  const { createServer } = await import("node:http");
  const blocker = createServer();
  await new Promise<void>((r) => blocker.listen(0, "127.0.0.1", () => r()));
  const busy = (blocker.address() as { port: number }).port;
  const { fetch } = fakeFetch([ok({ access_token: "A", refresh_token: "R", expires_in: 3600 })]);
  try {
    await signInWithLoopback({
      clientId: "cid",
      port: busy,
      fetch,
      open: async (url) => {
        const u = new URL(url);
        const redirect = u.searchParams.get("redirect_uri")!;
        assert.notEqual(new URL(redirect).port, String(busy));
        await globalThis.fetch(`${redirect}?code=C&state=${u.searchParams.get("state")}`);
      },
    });
  } finally {
    blocker.close();
  }
});

test("time running out rejects", async () => {
  await assert.rejects(signInWithLoopback({ clientId: "cid", port: 0, timeoutMs: 30, open: () => undefined }), /timed out/);
});

test("loopbackPage escapes the message", () => {
  assert.match(loopbackPage({ ok: false, message: "<b>no</b>" }), /&lt;b&gt;no&lt;\/b&gt;/);
});
