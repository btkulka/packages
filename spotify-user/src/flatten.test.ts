import assert from "node:assert/strict";
import { test } from "node:test";
import { isSpotifyClientId, spotifyUserFromEnv } from "./credential.js";
import { toPlaylistEntry, toUri, toUserTrack } from "./flatten.js";

test("an episode reads its show as the album and its own release date", () => {
  const e = toUserTrack({ id: "e1", uri: "spotify:episode:e1", type: "episode", name: "Ep", show: { id: "sh", name: "Show", images: [{ url: "i" }] }, release_date: "2026-02-02", duration_ms: 5 });
  assert.equal(e.type, "episode");
  assert.deepEqual(e.album, { id: "sh", name: "Show", releaseDate: "2026-02-02", imageUrl: "i" });
  assert.equal(e.url, "https://open.spotify.com/episode/e1");
});

test("a playlist row with neither item nor track is an unavailable row", () => {
  assert.deepEqual(toPlaylistEntry({ added_at: "d" }, 7), { position: 7, addedAt: "d", addedBy: null, isLocal: false, track: null });
});

test("toUri takes IDs, URIs and links of the kind asked for", () => {
  assert.equal(toUri("playlist", "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=x"), "spotify:playlist:37i9dQZF1DXcBWIGoYBM5M");
  assert.equal(toUri("track", "spotify:track:4uLU6hMCjMI75M1A2tKUQC"), "spotify:track:4uLU6hMCjMI75M1A2tKUQC");
  assert.equal(toUri("track", "4uLU6hMCjMI75M1A2tKUQC"), "spotify:track:4uLU6hMCjMI75M1A2tKUQC");
  assert.equal(toUri("track", "https://open.spotify.com/album/4aawyAB9vmqN3uQ7FjRGTy"), null);
});

test("the credential reads SPOTIFY_CLIENT_ID and knows a client ID's shape", () => {
  assert.deepEqual(spotifyUserFromEnv({ SPOTIFY_CLIENT_ID: "  abc " }), { clientId: "abc" });
  assert.deepEqual(spotifyUserFromEnv({ SPOTIFY_CLIENT_ID: " " }), {});
  assert.equal(isSpotifyClientId("0123456789abcdef0123456789ABCDEF"), true);
  assert.equal(isSpotifyClientId("nope"), false);
});
