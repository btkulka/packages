import assert from "node:assert/strict";
import { test } from "node:test";
import { SpotifyAuthError } from "./errors.js";
import { fakeFetch, ok } from "./fake-fetch.test.js";
import { authorize, base64Url, challengeFor, exchangeCode, randomVerifier, readCallback, refreshToken, SPOTIFY_USER_SCOPES } from "./pkce.js";

test("challengeFor matches RFC 7636's worked example", async () => {
  assert.equal(await challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("base64Url has no padding and uses - and _", () => {
  assert.equal(base64Url(new Uint8Array([0xfb, 0xff])), "-_8");
  assert.equal(base64Url(new Uint8Array([1, 2, 3])), "AQID");
});

test("randomVerifier stays in 43–128 unreserved characters", () => {
  assert.match(randomVerifier(), /^[A-Za-z0-9\-._~]{64}$/);
  assert.equal(randomVerifier(10).length, 43);
  assert.equal(randomVerifier(500).length, 128);
});

test("authorize builds Spotify's URL with S256, the state and every scope", async () => {
  const a = await authorize({ clientId: " abc ", redirectUri: "http://127.0.0.1:43117/callback" });
  const u = new URL(a.url);
  assert.equal(u.origin + u.pathname, "https://accounts.spotify.com/authorize");
  assert.equal(u.searchParams.get("client_id"), "abc");
  assert.equal(u.searchParams.get("response_type"), "code");
  assert.equal(u.searchParams.get("redirect_uri"), "http://127.0.0.1:43117/callback");
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(u.searchParams.get("code_challenge"), await challengeFor(a.verifier));
  assert.equal(u.searchParams.get("state"), a.state);
  assert.equal(u.searchParams.get("scope"), SPOTIFY_USER_SCOPES.join(" "));
  assert.equal(u.searchParams.get("show_dialog"), null);
});

test("authorize without a client ID is a sign-in error", async () => {
  await assert.rejects(authorize({ clientId: " ", redirectUri: "http://127.0.0.1:1/callback" }), SpotifyAuthError);
});

test("readCallback takes the code, refuses a wrong state and says when the person said no", () => {
  assert.deepEqual(readCallback("http://127.0.0.1:43117/callback?code=C&state=S", "S"), { code: "C" });
  assert.throws(() => readCallback("/callback?code=C&state=X", "S"), /state/);
  assert.throws(() => readCallback("/callback?error=access_denied&state=S", "S"), /cancelled/);
  assert.throws(() => readCallback("/callback?state=S", "S"), /no code/);
});

test("exchangeCode posts the PKCE fields, no secret, and keeps when it was granted", async () => {
  const { fetch, calls } = fakeFetch([ok({ access_token: "A", refresh_token: "R", expires_in: 3600, scope: "user-top-read" })]);
  const t = await exchangeCode({ clientId: "cid", code: "C", verifier: "V", redirectUri: "http://127.0.0.1:43117/callback", fetch, now: () => 1_000 });
  assert.deepEqual(calls[0]!.body, { grant_type: "authorization_code", code: "C", redirect_uri: "http://127.0.0.1:43117/callback", client_id: "cid", code_verifier: "V" });
  assert.equal(calls[0]!.headers.Authorization, undefined);
  assert.deepEqual(t, { accessToken: "A", refreshToken: "R", expiresAt: 3_601_000, scope: "user-top-read", grantedAt: 1_000 });
});

test("refreshToken keeps the old refresh token when Spotify sends none, and takes a rotated one", async () => {
  const old = { accessToken: "A", refreshToken: "R1", expiresAt: 0, scope: "s", grantedAt: 5 };
  const a = fakeFetch([ok({ access_token: "A2", expires_in: 3600 })]);
  const kept = await refreshToken({ clientId: "cid", token: old, fetch: a.fetch, now: () => 10 });
  assert.deepEqual(a.calls[0]!.body, { grant_type: "refresh_token", refresh_token: "R1", client_id: "cid" });
  assert.equal(kept.refreshToken, "R1");
  assert.equal(kept.scope, "s");
  assert.equal(kept.grantedAt, 5);
  const b = fakeFetch([ok({ access_token: "A3", refresh_token: "R2", expires_in: 60 })]);
  const rotated = await refreshToken({ clientId: "cid", token: old, fetch: b.fetch, now: () => 10 });
  assert.equal(rotated.refreshToken, "R2");
  assert.equal(rotated.expiresAt, 60_010);
});

test("refreshToken's invalid_grant is a sign-in error", async () => {
  const { fetch } = fakeFetch([{ status: 400, body: { error: "invalid_grant", error_description: "Refresh token revoked" } }]);
  await assert.rejects(refreshToken({ clientId: "cid", token: { accessToken: "A", refreshToken: "R", expiresAt: 0, scope: "" }, fetch }), (e: unknown) => {
    assert.ok(e instanceof SpotifyAuthError);
    assert.equal(e.reason, "invalid_grant");
    assert.match(e.message, /Refresh token revoked/);
    return true;
  });
});
