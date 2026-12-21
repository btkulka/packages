import { test } from "node:test";
import assert from "node:assert/strict";
import {
  authorizeUrl,
  createPkcePair,
  createSpotifyUserClient,
  exchangeCode,
  isSpotifyRateLimitError,
  isSpotifySignInError,
  isSpotifyUnregisteredUserError,
  pkceChallenge,
  randomVerifier,
  refreshUserToken,
  type FetchLike,
  type FetchLikeInit,
  type SpotifyUserToken,
  type SpotifyUserTokenStore,
} from "./index.js";

type Route = [match: string, status: number, body: unknown, headers?: Record<string, string>];

/** Answers by URL substring (and optional "METHOD " prefix), first match wins; repeated matches are used in order, the last sticks. */
function stub(routes: Route[]) {
  const calls: { url: string; init?: FetchLikeInit }[] = [];
  const queue = [...routes];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const method = init?.method ?? "GET";
    const hit = (m: string) => {
      const sp = m.indexOf(" ");
      if (sp > 0 && /^[A-Z]+$/.test(m.slice(0, sp))) return method === m.slice(0, sp) && url.includes(m.slice(sp + 1));
      return url.includes(m);
    };
    const i = queue.findIndex(([m]) => hit(m));
    if (i === -1) return { ok: false, status: 404, text: async () => JSON.stringify({ error: { status: 404, message: `no stub for ${method} ${url}` } }) };
    const [m, status, body, headers] = queue[i]!;
    if (queue.findIndex(([n], j) => j > i && n === m) !== -1) queue.splice(i, 1);
    const h = new Map(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (n: string) => h.get(n.toLowerCase()) ?? null },
      text: async () => (body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body)),
    };
  };
  return { fetch: fn, calls };
}

function memoryStore(initial: SpotifyUserToken | null) {
  const saves: (SpotifyUserToken | null)[] = [];
  let current = initial;
  const store: SpotifyUserTokenStore = {
    load: async () => current,
    save: async (t) => {
      saves.push(t);
      current = t;
    },
  };
  return { store, saves, current: () => current };
}

const good = (over: Partial<SpotifyUserToken> = {}): SpotifyUserToken => ({
  accessToken: "acc",
  refreshToken: "ref",
  expiresAt: Date.now() + 3600_000,
  scope: "user-library-read",
  ...over,
});

const form = (init?: FetchLikeInit) => Object.fromEntries(new URLSearchParams(init?.body ?? ""));
const json = (init?: FetchLikeInit) => JSON.parse(init?.body ?? "null");

test("the PKCE challenge is RFC 7636's own example", async () => {
  assert.equal(await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("verifiers use only PKCE's characters and keep to 43–128", async () => {
  for (const n of [10, 43, 64, 128, 500]) {
    const v = randomVerifier(n);
    assert.match(v, /^[A-Za-z0-9\-._~]+$/);
    assert.equal(v.length, Math.min(128, Math.max(43, n)));
  }
  const p = await createPkcePair();
  assert.equal(p.challenge, await pkceChallenge(p.verifier));
  assert.notEqual(randomVerifier(), randomVerifier());
});

test("authorizeUrl asks for a code with an S256 challenge and the playlist scopes", () => {
  const u = new URL(authorizeUrl({ clientId: " cid ", redirectUri: "http://127.0.0.1:4801/api/spotify/callback", codeChallenge: "chal", state: "st", showDialog: true }));
  assert.equal(u.origin + u.pathname, "https://accounts.spotify.com/authorize");
  const q = Object.fromEntries(u.searchParams);
  assert.equal(q.client_id, "cid");
  assert.equal(q.response_type, "code");
  assert.equal(q.redirect_uri, "http://127.0.0.1:4801/api/spotify/callback");
  assert.equal(q.code_challenge_method, "S256");
  assert.equal(q.code_challenge, "chal");
  assert.equal(q.state, "st");
  assert.equal(q.show_dialog, "true");
  assert.ok(q.scope!.split(" ").includes("playlist-modify-private"));
  assert.ok(q.scope!.split(" ").includes("user-library-read"));
});

test("exchangeCode sends the verifier and no secret, and reads the tokens", async () => {
  const s = stub([["accounts.spotify.com/api/token", 200, { access_token: "a1", refresh_token: "r1", expires_in: 3600, scope: "x y" }]]);
  const t = await exchangeCode({ clientId: "cid", redirectUri: "http://127.0.0.1:1/cb", code: "c0de", codeVerifier: "ver", fetch: s.fetch });
  assert.equal(t.accessToken, "a1");
  assert.equal(t.refreshToken, "r1");
  assert.equal(t.scope, "x y");
  assert.ok(t.expiresAt > Date.now() + 3500_000);
  const init = s.calls[0]!.init!;
  assert.equal(init.method, "POST");
  assert.equal(init.headers!.Authorization, undefined);
  assert.deepEqual(form(init), { grant_type: "authorization_code", code: "c0de", redirect_uri: "http://127.0.0.1:1/cb", client_id: "cid", code_verifier: "ver" });
});

test("a refresh keeps the old refresh token when Spotify sends none, and takes a rotated one", async () => {
  const kept = await refreshUserToken({ clientId: "cid", refreshToken: "old", fetch: stub([["api/token", 200, { access_token: "a2", expires_in: 3600 }]]).fetch });
  assert.equal(kept.refreshToken, "old");
  const s = stub([["api/token", 200, { access_token: "a3", refresh_token: "new", expires_in: 3600 }]]);
  const rotated = await refreshUserToken({ clientId: "cid", refreshToken: "old", fetch: s.fetch });
  assert.equal(rotated.refreshToken, "new");
  assert.deepEqual(form(s.calls[0]!.init), { grant_type: "refresh_token", refresh_token: "old", client_id: "cid" });
});

test("invalid_grant is a sign-in error; other auth failures are not", async () => {
  const refused = stub([["api/token", 400, { error: "invalid_grant", error_description: "Refresh token revoked" }]]);
  await assert.rejects(refreshUserToken({ clientId: "c", refreshToken: "r", fetch: refused.fetch }), (e) => isSpotifySignInError(e) && /revoked/.test((e as Error).message));
  const bad = stub([["api/token", 400, { error: "invalid_client" }]]);
  await assert.rejects(refreshUserToken({ clientId: "c", refreshToken: "r", fetch: bad.fetch }), (e) => !isSpotifySignInError(e) && /invalid_client/.test((e as Error).message));
});

test("no saved token means a sign-in error, without a request", async () => {
  const s = stub([]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(null).store, fetch: s.fetch });
  assert.equal(await c.isSignedIn(), false);
  await assert.rejects(c.me(), (e) => isSpotifySignInError(e));
  assert.equal(s.calls.length, 0);
});

test("a token near expiry is refreshed once for calls made together, and saved", async () => {
  const m = memoryStore(good({ expiresAt: Date.now() + 10_000 }));
  const s = stub([
    ["api/token", 200, { access_token: "fresh", refresh_token: "ref2", expires_in: 3600 }],
    ["/v1/me", 200, { id: "ben", display_name: "Ben", images: [{ url: "big", width: 300 }, { url: "small", width: 64 }] }],
  ]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: m.store, fetch: s.fetch });
  const [a, b] = await Promise.all([c.me(), c.me()]);
  assert.equal(a.name, "Ben");
  assert.equal(b.imageUrl, "small");
  assert.equal(s.calls.filter((x) => x.url.includes("api/token")).length, 1);
  assert.equal(m.current()!.accessToken, "fresh");
  assert.equal(m.current()!.refreshToken, "ref2");
  assert.ok(s.calls.filter((x) => x.url.includes("/v1/me")).every((x) => x.init!.headers!.Authorization === "Bearer fresh"));
});

test("a 401 refreshes and retries once", async () => {
  const m = memoryStore(good());
  const s = stub([
    ["/v1/me", 401, { error: { status: 401, message: "The access token expired" } }],
    ["/v1/me", 200, { id: "ben" }],
    ["api/token", 200, { access_token: "again", expires_in: 3600 }],
  ]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: m.store, fetch: s.fetch });
  assert.equal((await c.me()).id, "ben");
  assert.equal(s.calls.at(-1)!.init!.headers!.Authorization, "Bearer again");
});

test("a user the app hasn't registered is told apart, and the token stays", async () => {
  const m = memoryStore(good());
  const s = stub([["/v1/me", 403, { error: { status: 403, message: "Check settings on https://developer.spotify.com/dashboard, the user may not be registered." } }]]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: m.store, fetch: s.fetch });
  await assert.rejects(c.me(), (e) => isSpotifyUnregisteredUserError(e) && !isSpotifySignInError(e));
  assert.deepEqual(m.saves, []);
  const other = stub([["/v1/me", 403, { error: { status: 403, message: "Insufficient client scope" } }]]);
  await assert.rejects(createSpotifyUserClient({ clientId: "cid", tokenStore: m.store, fetch: other.fetch }).me(), (e) => !isSpotifyUnregisteredUserError(e));
});

test("a revoked refresh token signs the user out", async () => {
  const m = memoryStore(good({ expiresAt: 0 }));
  const s = stub([["api/token", 400, { error: "invalid_grant", error_description: "Refresh token revoked" }]]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: m.store, fetch: s.fetch });
  await assert.rejects(c.me(), (e) => isSpotifySignInError(e));
  assert.equal(m.current(), null);
  assert.equal(await c.isSignedIn(), false);
});

test("a 429 waits out Retry-After and a 5xx on a read is tried again", async () => {
  const s = stub([
    ["/v1/me", 429, {}, { "Retry-After": "0" }],
    ["/v1/me", 503, "busy"],
    ["/v1/me", 200, { id: "ben" }],
  ]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch });
  // The 5xx backoff starts at 500ms; fine for one retry.
  assert.equal((await c.me()).id, "ben");
  assert.equal(s.calls.length, 3);
});

test("Spotify asking for a long wait fails at once and is kept: calls until then send nothing", async () => {
  const s = stub([
    ["/v1/me/player/recently-played", 429, { error: { status: 429, message: "API rate limit exceeded" } }, { "Retry-After": "5400" }],
    ["/v1/me", 200, { id: "ben" }],
  ]);
  const told: number[] = [];
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch, onRateLimited: (u) => told.push(u) });
  const before = Date.now();
  await assert.rejects(c.recentlyPlayed(), (e: unknown) => isSpotifyRateLimitError(e) && e.status === 429 && e.until >= before + 5400_000 && /1 h 30 min/.test(e.message));
  assert.equal(told.length, 1);
  assert.equal(c.rateLimitedUntil(), told[0]);
  await assert.rejects(c.me(), (e: unknown) => isSpotifyRateLimitError(e) && e.until === told[0]);
  assert.equal(s.calls.length, 1);

  // A wait kept from before a restart holds too; one that's over doesn't.
  const later = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch, rateLimitedUntil: Date.now() + 60_000 });
  await assert.rejects(later.me(), (e: unknown) => isSpotifyRateLimitError(e));
  const over = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch, rateLimitedUntil: Date.now() - 1 });
  assert.equal(over.rateLimitedUntil(), null);
  assert.equal((await over.me()).id, "ben");
});

test("newSavedTracks stops on the page where it meets a known song and gives Spotify's count", async () => {
  const track = (id: string) => ({ id, uri: `spotify:track:${id}`, name: id, artists: [{ id: "ar", name: "A" }], album: { id: "al", name: "Al" } });
  const s = stub([
    ["/v1/me/tracks?limit=50", 200, {
      items: [{ added_at: "2026-12-20T10:00:00Z", track: track("n1") }, { added_at: "2026-12-19T10:00:00Z", track: track("n2") }],
      next: "https://api.spotify.com/v1/me/tracks?offset=2&limit=50",
      total: 6,
    }],
    ["/v1/me/tracks?offset=2", 200, {
      items: [{ added_at: "2026-12-18T10:00:00Z", track: track("n3") }, { added_at: "2026-01-01T00:00:00Z", track: track("old1") }, { added_at: "2025-01-01T00:00:00Z", track: track("old2") }],
      next: "https://api.spotify.com/v1/me/tracks?offset=5&limit=50",
      total: 6,
    }],
    ["/v1/me/tracks?offset=5", 200, { items: [{ added_at: "2024-01-01T00:00:00Z", track: track("old3") }], next: null, total: 6 }],
  ]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch, pageDelayMs: 0 });
  const known = new Map([["old1", "2026-01-01T00:00:00Z"], ["old2", "2025-01-01T00:00:00Z"], ["old3", "2024-01-01T00:00:00Z"]]);
  const r = await c.newSavedTracks((x) => known.get(x.track.id) === x.addedAt);
  assert.deepEqual(r.songs.map((x) => x.track.id), ["n1", "n2", "n3"]);
  assert.equal(r.total, 6);
  assert.equal(r.reachedKnown, true);
  assert.equal(s.calls.length, 2);

  // Nothing known: the whole list, and it says so.
  const all = await c.newSavedTracks(() => false);
  assert.equal(all.songs.length, 6);
  assert.equal(all.reachedKnown, false);
});

test("savedTracks follows next and flattens each track", async () => {
  const track = (id: string) => ({
    id,
    uri: `spotify:track:${id}`,
    name: `Song ${id}`,
    artists: [{ id: "ar1", name: "Artist" }],
    album: { id: "al1", name: "Album", release_date: "2019-03", release_date_precision: "month", images: [{ url: "img", width: 640 }] },
    duration_ms: 200000,
    explicit: true,
    external_ids: { isrc: "USX" },
  });
  const s = stub([
    ["/v1/me/tracks?limit=50", 200, { items: [{ added_at: "2026-01-02T00:00:00Z", track: track("t1") }, { added_at: "x", track: null }], next: "https://api.spotify.com/v1/me/tracks?offset=50&limit=50", total: 3 }],
    ["/v1/me/tracks?offset=50", 200, { items: [{ added_at: "2025-12-01T00:00:00Z", track: track("t2") }], next: null, total: 3 }],
  ]);
  const progress: [number, number][] = [];
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch, pageDelayMs: 0 });
  const liked = await c.savedTracks((a, b) => progress.push([a, b]));
  assert.equal(liked.length, 2);
  assert.equal(liked[0]!.addedAt, "2026-01-02T00:00:00Z");
  assert.deepEqual(liked[0]!.track.artists, [{ id: "ar1", name: "Artist" }]);
  assert.equal(liked[0]!.track.releaseDate, "2019-03");
  assert.equal(liked[0]!.track.releaseDatePrecision, "month");
  assert.equal(liked[0]!.track.isrc, "USX");
  assert.equal(liked[0]!.track.explicit, true);
  assert.equal(liked[1]!.track.id, "t2");
  assert.deepEqual(progress, [[2, 3], [3, 3]]);
});

test("playlistItems reads /items, prefers item over track, and keeps episodes and local files apart", async () => {
  const s = stub([
    [
      "/v1/playlists/p1/items",
      200,
      {
        items: [
          { added_at: "2026-02-01T00:00:00Z", added_by: { id: "ben" }, is_local: false, item: { type: "track", id: "t1", uri: "spotify:track:t1", name: "New" }, track: { type: "track", id: "old" } },
          { added_at: "2026-02-02T00:00:00Z", is_local: false, track: { type: "track", id: "t2", uri: "spotify:track:t2", name: "Fallback" } },
          { added_at: "2026-02-03T00:00:00Z", is_local: false, item: { type: "episode", id: "e1", uri: "spotify:episode:e1" } },
          { added_at: "2026-02-04T00:00:00Z", is_local: true, item: { type: "track", id: null, uri: "spotify:local:a:b:c:1", name: "Local", is_local: true } },
        ],
        next: null,
        total: 4,
      },
    ],
  ]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch });
  const items = await c.playlistItems("p1");
  assert.match(s.calls[0]!.url, /\/v1\/playlists\/p1\/items\?limit=100$/);
  assert.equal(items[0]!.track!.id, "t1");
  assert.equal(items[0]!.addedBy, "ben");
  assert.equal(items[1]!.track!.id, "t2");
  assert.equal(items[2]!.type, "episode");
  assert.equal(items[2]!.track, null);
  assert.equal(items[2]!.uri, "spotify:episode:e1");
  assert.equal(items[3]!.isLocal, true);
  assert.equal(items[3]!.track!.id, "");
});

test("createPlaylist posts to /me/playlists and reads the count from items.total", async () => {
  const s = stub([["POST /v1/me/playlists", 201, { id: "new1", name: "Deep 124", owner: { id: "ben", display_name: "Ben" }, items: { total: 0 }, snapshot_id: "s0", public: false }]]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch });
  const p = await c.createPlaylist({ name: "Deep 124", description: "Kept by Tidepool" });
  assert.equal(p.id, "new1");
  assert.equal(p.ownerName, "Ben");
  assert.equal(p.trackCount, 0);
  assert.equal(p.url, "https://open.spotify.com/playlist/new1");
  assert.deepEqual(json(s.calls[0]!.init), { name: "Deep 124", description: "Kept by Tidepool", public: false, collaborative: false });
  assert.equal(s.calls[0]!.init!.headers!["Content-Type"], "application/json");
});

test("addItems sends 100 URIs a request; removeItems sends items with the snapshot once", async () => {
  const uris = Array.from({ length: 205 }, (_, i) => `spotify:track:t${i}`);
  const s = stub([
    ["POST /v1/playlists/p1/items", 201, { snapshot_id: "a" }],
    ["DELETE /v1/playlists/p1/items", 200, { snapshot_id: "d" }],
  ]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch });
  assert.equal(await c.addItems("p1", uris), "a");
  const adds = s.calls.filter((x) => x.init?.method === "POST");
  assert.deepEqual(adds.map((x) => json(x.init).uris.length), [100, 100, 5]);
  assert.equal(await c.removeItems("p1", [...uris.slice(0, 150), uris[0]!], { snapshotId: "snap" }), "d");
  const dels = s.calls.filter((x) => x.init?.method === "DELETE").map((x) => json(x.init));
  assert.equal(dels.length, 2);
  assert.deepEqual(dels[0].items[0], { uri: "spotify:track:t0" });
  assert.equal(dels[0].items.length, 100);
  assert.equal(dels[0].snapshot_id, "snap");
  assert.equal(dels[1].snapshot_id, undefined);
  assert.equal(dels[1].items.length, 50);
});

test("getArtists asks 50 at a time, skips bad and repeated ids and drops nulls", async () => {
  const ids = Array.from({ length: 60 }, (_, i) => `a${i}`);
  const s = stub([["/v1/artists?ids=", 200, { artists: [{ id: "a0", name: "A", genres: ["deep house"] }, null] }]]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch, pageDelayMs: 0 });
  const got = await c.getArtists([...ids, "a0", "bad id!"]);
  assert.equal(s.calls.length, 2);
  assert.equal(decodeURIComponent(new URL(s.calls[0]!.url).searchParams.get("ids")!).split(",").length, 50);
  assert.equal(decodeURIComponent(new URL(s.calls[1]!.url).searchParams.get("ids")!).split(",").length, 10);
  assert.equal(got.length, 2);
  assert.deepEqual(got[0]!.genres, ["deep house"]);
});

test("a write that times out is not sent again", async () => {
  let n = 0;
  const fetch: FetchLike = async () => {
    n++;
    throw new Error("socket hang up");
  };
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch });
  await assert.rejects(c.addItems("p1", ["spotify:track:x"]), /socket hang up/);
  assert.equal(n, 1);
});

test("recentlyPlayed asks for plays after a time and gives the cursor for the next call", async () => {
  const s = stub([
    [
      "/v1/me/player/recently-played",
      200,
      {
        items: [
          { played_at: "2026-12-20T10:05:00.000Z", track: { id: "t2", uri: "spotify:track:t2", name: "B" }, context: { uri: "spotify:playlist:p1" } },
          { played_at: "2026-12-20T10:01:00.000Z", track: { id: "t1", uri: "spotify:track:t1", name: "A" }, context: null },
          null,
        ],
        cursors: { after: "1766224500000", before: "1766224860000" },
      },
    ],
  ]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch });
  const r = await c.recentlyPlayed({ after: 1766220000000 });
  const q = new URL(s.calls[0]!.url).searchParams;
  assert.equal(q.get("limit"), "50");
  assert.equal(q.get("after"), "1766220000000");
  assert.equal(r.plays.length, 2);
  assert.equal(r.plays[0]!.track.id, "t2");
  assert.equal(r.plays[0]!.context, "spotify:playlist:p1");
  assert.equal(r.cursor, 1766224500000);
});

test("saveToLibrary and removeFromLibrary send URIs 40 a request in the query; libraryContains answers in the order asked", async () => {
  const uris = Array.from({ length: 45 }, (_, i) => `spotify:track:t${i}`);
  const s = stub([
    ["PUT /v1/me/library", 200, undefined],
    ["DELETE /v1/me/library", 200, undefined],
    ["GET /v1/me/library/contains", 200, [true, false]],
  ]);
  const c = createSpotifyUserClient({ clientId: "cid", tokenStore: memoryStore(good()).store, fetch: s.fetch, pageDelayMs: 0 });
  await c.saveToLibrary([...uris, uris[0]!, "not a uri"]);
  const puts = s.calls.filter((x) => x.init?.method === "PUT");
  assert.deepEqual(
    puts.map((x) => new URL(x.url).searchParams.get("uris")!.split(",").length),
    [40, 5],
  );
  assert.equal(new URL(puts[0]!.url).searchParams.get("uris")!.split(",")[0], "spotify:track:t0");
  assert.equal(puts[0]!.init?.body ?? undefined, undefined);
  await c.removeFromLibrary(["spotify:track:t1"]);
  const del = s.calls.find((x) => x.init?.method === "DELETE")!;
  assert.equal(new URL(del.url).pathname, "/v1/me/library");
  assert.equal(new URL(del.url).searchParams.get("uris"), "spotify:track:t1");
  assert.deepEqual(await c.libraryContains(["spotify:track:a", "bad", "spotify:track:b"]), [true, false, false]);
  const ask = s.calls.find((x) => x.url.includes("/contains"))!;
  assert.equal(new URL(ask.url).searchParams.get("uris"), "spotify:track:a,spotify:track:b");
  await c.saveToLibrary([]);
  assert.equal(s.calls.filter((x) => x.init?.method === "PUT").length, 2);
});
