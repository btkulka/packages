import assert from "node:assert/strict";
import { test } from "node:test";
import { createSpotifyUserClient, memoryTokenStore, type SpotifyUserClientOptions } from "./client.js";
import { SpotifyAuthError, SpotifyUserError } from "./errors.js";
import { apiError, fakeFetch, ok, type FakeCall, type Reply } from "./fake-fetch.test.js";
import type { SpotifyUserToken } from "./pkce.js";

const NOW = 1_000_000;
const fresh = (over: Partial<SpotifyUserToken> = {}): SpotifyUserToken => ({ accessToken: "A1", refreshToken: "R1", expiresAt: NOW + 3_600_000, scope: "", ...over });

function client(replies: Reply[] | ((c: FakeCall, i: number) => Reply), token: SpotifyUserToken | null = fresh(), extra: Partial<SpotifyUserClientOptions> = {}) {
  const f = fakeFetch(replies);
  const store = memoryTokenStore(token);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: store, fetch: f.fetch, now: () => NOW, pageDelayMs: 0, attempts: 3, ...extra });
  return { c, calls: f.calls, store };
}

const track = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  uri: `spotify:track:${id}`,
  type: "track",
  name: `Song ${id}`,
  artists: [{ id: "ar1", name: "Artist" }],
  album: { id: "al1", name: "Album", release_date: "2024-05-01", images: [{ url: "small", width: 64 }, { url: "big", width: 640 }] },
  duration_ms: 200_000,
  explicit: false,
  external_ids: { isrc: `ISRC${id}` },
  ...extra,
});

test("no stored token is a sign-in error, and nothing is fetched", async () => {
  const { c, calls } = client([ok()], null);
  await assert.rejects(c.me(), SpotifyAuthError);
  assert.equal(calls.length, 0);
  assert.equal(await c.isSignedIn(), false);
});

test("a token about to run out is refreshed once for calls made together, and the new one is stored", async () => {
  const { c, calls, store } = client((call) => (call.host === "accounts.spotify.com" ? ok({ access_token: "A2", expires_in: 3600 }) : ok({ id: "u1", display_name: "Ben" })), fresh({ expiresAt: NOW + 30_000 }));
  const [a, b] = await Promise.all([c.me(), c.me()]);
  assert.equal(a.displayName, "Ben");
  assert.equal(b.id, "u1");
  assert.equal(calls.filter((x) => x.host === "accounts.spotify.com").length, 1);
  assert.deepEqual(calls.filter((x) => x.host === "api.spotify.com").map((x) => x.headers.Authorization), ["Bearer A2", "Bearer A2"]);
  assert.equal(store.current()!.accessToken, "A2");
  assert.equal(store.current()!.refreshToken, "R1");
});

test("a 401 refreshes once and retries; a second 401 means signing in again", async () => {
  let n = 0;
  const { c } = client((call) => {
    if (call.host === "accounts.spotify.com") return ok({ access_token: `A${++n + 1}`, expires_in: 3600 });
    return call.headers.Authorization === "Bearer A2" ? ok({ id: "u1" }) : apiError(401, "The access token expired");
  });
  assert.equal((await c.me()).id, "u1");

  const { c: c2 } = client((call) => (call.host === "accounts.spotify.com" ? ok({ access_token: "B2", expires_in: 3600 }) : apiError(401, "Invalid access token")));
  await assert.rejects(c2.me(), (e: unknown) => e instanceof SpotifyAuthError && e.status === 401);
});

test("invalid_grant on refresh clears the store", async () => {
  const { c, store } = client([{ status: 400, body: { error: "invalid_grant", error_description: "Refresh token revoked" } }], fresh({ expiresAt: NOW - 1 }));
  await assert.rejects(c.me(), SpotifyAuthError);
  assert.equal(store.current(), null);
});

test("a 429 waits out Retry-After and carries on", async () => {
  const { c, calls } = client([apiError(429, "API rate limit exceeded", { "Retry-After": "0" }), ok({ id: "u1" })]);
  assert.equal((await c.me()).id, "u1");
  assert.equal(calls.length, 2);
});

test("a 403 keeps Spotify's words and isn't retried", async () => {
  const { c, calls } = client([apiError(403, "Insufficient client scope")]);
  await assert.rejects(c.me(), (e: unknown) => e instanceof SpotifyUserError && !(e instanceof SpotifyAuthError) && /Insufficient client scope/.test(e.message));
  assert.equal(calls.length, 1);
});

test("playlists follow next, read items.total (or the deprecated tracks.total) and skip nulls", async () => {
  const { c, calls } = client([
    ok({ items: [{ id: "p1", name: "One", owner: { id: "ben", display_name: "Ben" }, snapshot_id: "s1", items: { total: 12 } }, null], total: 3, next: "https://api.spotify.com/v1/me/playlists?offset=2&limit=50" }),
    ok({ items: [{ id: "p2", name: "Two", tracks: { total: 4 }, public: false, collaborative: true }], total: 3, next: null }),
  ]);
  const seen: number[] = [];
  const lists = await c.playlists({ onProgress: (n) => seen.push(n) });
  assert.equal(calls[0]!.pathname, "/v1/me/playlists");
  assert.equal(calls[0]!.query.limit, "50");
  assert.equal(calls[1]!.query.offset, "2");
  assert.deepEqual(lists.map((p) => [p.id, p.total, p.ownerName]), [["p1", 12, "Ben"], ["p2", 4, ""]]);
  assert.equal(lists[1]!.collaborative, true);
  assert.equal(lists[0]!.url, "https://open.spotify.com/playlist/p1");
  assert.deepEqual(seen, [2, 3]);
});

test("playlistItems reads `item` (and the old `track`), keeps positions true and unavailable rows as null", async () => {
  const { c, calls } = client([
    ok({ items: [{ added_at: "2026-01-01T00:00:00Z", added_by: { id: "ben" }, is_local: false, item: track("t1") }, { added_at: "x", item: null }], total: 3, next: "https://api.spotify.com/v1/playlists/p1/items?offset=2" }),
    ok({ items: [{ track: track("t3", { is_local: true, id: null, uri: "spotify:local:a:b:c:200" }) }], total: 3, next: null }),
  ]);
  const rows = await c.playlistItems("p1");
  assert.equal(calls[0]!.pathname, "/v1/playlists/p1/items");
  assert.equal(calls[0]!.query.limit, "100");
  assert.deepEqual(rows.map((r) => [r.position, r.track?.id ?? null]), [[0, "t1"], [1, null], [2, ""]]);
  assert.equal(rows[0]!.addedBy, "ben");
  assert.equal(rows[0]!.track!.album.imageUrl, "big");
  assert.equal(rows[0]!.track!.isrc, "ISRCt1");
  assert.equal(rows[2]!.isLocal, true);
  assert.equal(rows[2]!.track!.isLocal, true);
});

test("savedTracks stops at max", async () => {
  const { c, calls } = client([ok({ items: [{ added_at: "d1", track: track("a") }, { added_at: "d2", track: track("b") }], total: 500, next: "https://api.spotify.com/v1/me/tracks?offset=2" })]);
  const liked = await c.savedTracks({ max: 1 });
  assert.equal(liked.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(liked[0]!.addedAt, "d1");
});

test("topTracks pages by 50 up to the limit asked", async () => {
  const fifty = Array.from({ length: 50 }, (_, i) => track(`t${i}`));
  const { c, calls } = client([ok({ items: fifty, next: "n" }), ok({ items: fifty.slice(0, 20), next: null })]);
  const top = await c.topTracks("short_term", { limit: 70 });
  assert.equal(top.length, 70);
  assert.deepEqual(calls.map((x) => [x.query.time_range, x.query.limit, x.query.offset]), [["short_term", "50", "0"], ["short_term", "20", "50"]]);
});

test("recentlyPlayed keeps when and where from", async () => {
  const { c } = client([ok({ items: [{ played_at: "p", track: track("a"), context: { uri: "spotify:playlist:x" } }, { played_at: "q", track: null }] })]);
  assert.deepEqual((await c.recentlyPlayed()).map((p) => [p.playedAt, p.track.id, p.contextUri]), [["p", "a", "spotify:playlist:x"]]);
});

test("artists go 50 to a call, deduped, and read genres when they're there", async () => {
  const ids = Array.from({ length: 60 }, (_, i) => `a${i}`);
  const { c, calls } = client((call) => ok({ artists: call.query.ids!.split(",").map((id) => (id === "a3" ? null : { id, name: id, genres: id === "a0" ? ["house"] : undefined })) }));
  const got = await c.artists([...ids, "a0", "bad id"]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.query.ids!.split(",").length, 50);
  assert.equal(got.length, 59);
  assert.deepEqual(got[0]!.genres, ["house"]);
  assert.deepEqual(got[1]!.genres, []);
});

test("searchTracks pages by 10 and stops when Spotify runs out", async () => {
  const ten = Array.from({ length: 10 }, (_, i) => track(`s${i}`));
  const { c, calls } = client([ok({ tracks: { items: ten, next: "n" } }), ok({ tracks: { items: ten.slice(0, 3), next: null } })]);
  const found = await c.searchTracks(' genre:"deep house" ', { limit: 25 });
  assert.equal(found.length, 13);
  assert.deepEqual(calls.map((x) => [x.query.q, x.query.type, x.query.limit, x.query.offset]), [['genre:"deep house"', "track", "10", "0"], ['genre:"deep house"', "track", "10", "10"]]);
  assert.deepEqual(await c.searchTracks("   "), []);
});

test("searchTracks never asks past offset 1000", async () => {
  const ten = Array.from({ length: 10 }, (_, i) => track(`s${i}`));
  const { c, calls } = client([ok({ tracks: { items: ten, next: "n" } })]);
  await c.searchTracks("x", { offset: 995, limit: 30 });
  assert.deepEqual(calls.map((x) => [x.query.offset, x.query.limit]), [["995", "5"]]);
});

test("createPlaylist posts to /me/playlists", async () => {
  const { c, calls } = client([ok({ id: "new", name: "Daily", snapshot_id: "s0", items: { total: 0 } }, 201)]);
  const p = await c.createPlaylist({ name: "Daily", description: "Made by Spotify Hub", public: false });
  assert.equal(calls[0]!.method, "POST");
  assert.equal(calls[0]!.pathname, "/v1/me/playlists");
  assert.deepEqual(calls[0]!.body, { name: "Daily", description: "Made by Spotify Hub", public: false });
  assert.equal(p.id, "new");
});

test("updatePlaylist sends only what changes, and nothing when nothing does", async () => {
  const { c, calls } = client([ok(undefined)]);
  await c.updatePlaylist("p1", { name: "N", description: undefined });
  await c.updatePlaylist("p1", {});
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, "PUT");
  assert.deepEqual(calls[0]!.body, { name: "N" });
});

test("addItems goes 100 at a time and moves its position along", async () => {
  const uris = Array.from({ length: 230 }, (_, i) => `spotify:track:t${i}`);
  const { c, calls } = client((_, i) => ok({ snapshot_id: `s${i}` }, 201));
  const snap = await c.addItems("p1", uris, { position: 5 });
  assert.deepEqual(calls.map((x) => [(x.body as { uris: string[] }).uris.length, (x.body as { position?: number }).position]), [[100, 5], [100, 105], [30, 205]]);
  assert.equal(calls[0]!.pathname, "/v1/playlists/p1/items");
  assert.equal(snap, "s2");
});

test("removeItems sends items: [{ uri }] with the snapshot, deduped", async () => {
  const { c, calls } = client([ok({ snapshot_id: "s9" })]);
  const snap = await c.removeItems("p1", ["spotify:track:a", "spotify:track:a", "spotify:track:b"], { snapshotId: "s1" });
  assert.equal(calls[0]!.method, "DELETE");
  assert.deepEqual(calls[0]!.body, { items: [{ uri: "spotify:track:a" }, { uri: "spotify:track:b" }], snapshot_id: "s1" });
  assert.equal(snap, "s9");
});

test("reorderItems sends the range", async () => {
  const { c, calls } = client([ok({ snapshot_id: "s2" })]);
  await c.reorderItems("p1", { rangeStart: 4, insertBefore: 0, snapshotId: "s1" });
  assert.deepEqual(calls[0]!.body, { range_start: 4, insert_before: 0, range_length: 1, snapshot_id: "s1" });
});

test("replaceItems puts the first 100 and posts the rest; an empty list clears", async () => {
  const uris = Array.from({ length: 150 }, (_, i) => `spotify:track:t${i}`);
  const { c, calls } = client((_, i) => ok({ snapshot_id: `s${i}` }));
  assert.equal(await c.replaceItems("p1", uris), "s1");
  assert.deepEqual(calls.map((x) => [x.method, (x.body as { uris: string[] }).uris.length]), [["PUT", 100], ["POST", 50]]);
  const { c: c2, calls: calls2 } = client([ok({ snapshot_id: "e" })]);
  await c2.replaceItems("p1", []);
  assert.deepEqual(calls2[0]!.body, { uris: [] });
});

test("library calls go 40 URIs at a time in the query; unfollow is DELETE /me/library", async () => {
  const uris = Array.from({ length: 45 }, (_, i) => `spotify:track:t${i}`);
  const { c, calls } = client((call) => (call.pathname.endsWith("/contains") ? ok(call.query.uris!.split(",").map((_, i) => i % 2 === 0)) : ok(undefined)));
  await c.saveToLibrary(uris);
  assert.deepEqual(calls.map((x) => [x.method, x.pathname, x.query.uris!.split(",").length]), [["PUT", "/v1/me/library", 40], ["PUT", "/v1/me/library", 5]]);
  const flags = await c.libraryContains(uris.slice(0, 3));
  assert.deepEqual(flags, [true, false, true]);
  await c.unfollowPlaylist("p1");
  assert.deepEqual([calls.at(-1)!.method, calls.at(-1)!.query.uris], ["DELETE", "spotify:playlist:p1"]);
});

test("request refuses hosts other than api.spotify.com", async () => {
  const { c, calls } = client([ok()]);
  await assert.rejects(c.request("https://example.com/v1/me"), /Only https:\/\/api.spotify.com/);
  assert.equal(calls.length, 0);
});

test("signOut forgets the token", async () => {
  const { c, store } = client([ok()]);
  await c.signOut();
  assert.equal(store.current(), null);
  await assert.rejects(c.me(), SpotifyAuthError);
});
