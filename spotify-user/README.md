# @btkulka/spotify-user

Spotify as a signed-in person, for Ben's apps. [`spotify-client`](../spotify-client) covers client credentials: public catalogue reads, with no person behind them. This package covers everything that needs one: a PKCE sign-in, refresh tokens that keep it going, the library, listening history and playlist writes.

- **Sign-in.** Authorization Code with PKCE (no client secret). `authorize()` gives the URL, `readCallback()` checks what came back, `exchangeCode()` swaps the code for a token. These work anywhere, a page included. **`signInWithLoopback()`** (from `@btkulka/spotify-user/loopback`, Node only) does all three around a one-shot server on `127.0.0.1` for Electron main and scripts.
- **Tokens.** The app hands in a store (`load`/`save`, sync or async) and the client does the rest:
  - It refreshes before the hour runs out, one refresh at a time however many calls are waiting.
  - It keeps a rotated refresh token, and keeps the old one when Spotify sends none.
  - A 401 gets one refresh and a retry.
  - `invalid_grant` clears the store and throws `SpotifyAuthError` (sign in again).
- **Calls**, on the Personal tier's paths (Spotify's December 2026 rules: what Development Mode became), all listed under API below. Built on http-kit: 429s wait out Retry-After, 5xx and dropped connections back off, an abort stops at once.
- **Flattened shapes** (`UserTrack`, `UserPlaylist`, `PlaylistEntry`, `UserArtist`…) an app can store and show; the raw objects are typed too.

ESM and CommonJS builds. The main entry is browser-safe (global fetch and WebCrypto, no `node:*`, no Buffer); `./loopback` needs `node:http`. Depends on http-kit and spotify-client (ID parsing).

```json
"dependencies": { "@btkulka/spotify-user": "file:../packages/spotify-user" }
```

## Setting up the Spotify app

1. On [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard), make an app (or use one), Web API ticked.
2. Under Redirect URIs, add **`http://127.0.0.1:43117/callback`** (`SPOTIFY_LOOPBACK_REDIRECT`). Spotify refuses `localhost`, and for PKCE it takes any port on a loopback address whose path matches. If 43117 is busy, the loopback signs in on a free port with no change on the dashboard.
3. On a Personal-tier app (what Development Mode became in December 2026), add the person under User Management (five at most). The app's owner needs Premium.
4. Put the client ID in Benhäus › Settings › Credentials under the `spotify-user` adapter (one field, `clientId`, env `SPOTIFY_CLIENT_ID`). Its Test opens the authorize page without signing in. A 302 means the client ID and redirect are right, and a hint says which one is wrong otherwise.

## Use

```ts
import { createSpotifyUserClient, needsSignIn, type SpotifyUserTokenStore } from "@btkulka/spotify-user";
import { signInWithLoopback } from "@btkulka/spotify-user/loopback";

const store: SpotifyUserTokenStore = {
  load: () => readEncrypted("spotify.token"),       // the app's own settings table; encrypt it (Electron's safeStorage)
  save: (t) => writeEncrypted("spotify.token", t),  // null: signed out
};
const spotify = createSpotifyUserClient({ clientId, tokenStore: store });

if (!(await spotify.isSignedIn())) {
  await spotify.setToken(await signInWithLoopback({ clientId, open: (url) => shell.openExternal(url) }));
}

const me = await spotify.me();
const lists = await spotify.playlists({ onProgress: (n, total) => … });
const rows = await spotify.playlistItems(lists[0].id);
const daily = await spotify.createPlaylist({ name: "Daily", public: false, description: "Made by Spotify Hub" });
await spotify.replaceItems(daily.id, rows.flatMap((r) => (r.track && !r.isLocal ? [r.track.uri] : [])));

try { … } catch (e) { if (needsSignIn(e)) showSignIn(); }
```

## API

### Sign-in (`pkce.ts`; `loopback.ts`)

- `authorize({ clientId, redirectUri, scopes?, showDialog? })` → `{ url, verifier, state, redirectUri }`. Scopes default to `SPOTIFY_USER_SCOPES` (every call below).
- `readCallback(url, state)` → `{ code }`. Throws `SpotifyAuthError` for a refusal ("cancelled"), a wrong state or no code.
- `exchangeCode({ clientId, code, verifier, redirectUri })` and `refreshToken({ clientId, token })` → `SpotifyUserToken` `{ accessToken, refreshToken, expiresAt, scope, grantedAt }`. Spotify's refresh tokens stop 180 days after `grantedAt`, refreshing or not.
- `challengeFor(verifier)`, `randomVerifier()`, `base64Url()`, `authorizeUrl()`: the pieces.
- `signInWithLoopback({ clientId, open, scopes?, port? = 43117, path? = "/callback", timeoutMs? = 300000, signal?, showDialog?, page? })` → the token. A busy port falls back to a free one; time running out, the signal, or a refusal in the browser rejects with `SpotifyAuthError`. The browser tab gets a short page saying it can close (`page` to dress it).

### The client (`createSpotifyUserClient({ clientId, tokenStore, … })`)

Options: `fetch`, `timeoutMs` (20 000 per attempt), `refreshMarginMs` (120 000), `attempts` (4), `maxRetryAfterMs` (60 000), `pageDelayMs` (50 between pages), `market` (`"from_token"`), `now`.

| Call | What it does |
|---|---|
| `getToken()`, `getAccessToken()`, `isSignedIn()`, `setToken(t)`, `signOut()` | the token. `signOut` forgets it here; Spotify keeps the grant until the person removes the app at spotify.com/account/apps |
| `request(path, { method, query, body, signal })` | any other call under `https://api.spotify.com/v1` (other hosts are refused) |
| `me()` | `UserProfile` (Spotify no longer sends email, country or product) |
| `playlists({ onProgress })` | every playlist, 50 a page: `UserPlaylist` with `snapshotId` and `total` (`items.total`, or the deprecated `tracks.total`) |
| `playlist(id)` | one playlist's details |
| `playlistItems(id, { onProgress })` | every row, 100 a page (`/playlists/{id}/items`, reading `item` or the old `track`). Unavailable and local rows stay, so positions are true. Spotify's editorial playlists answer 404 |
| `savedTracks({ max, onProgress })` | liked songs, newest first |
| `topTracks(range, { limit })`, `topArtists(range, { limit })` | `short_term`, `medium_term`, `long_term`; up to 100 |
| `recentlyPlayed({ limit })` | the last 50 plays with `playedAt` and `contextUri` |
| `artists(ids)` | 50 a call, deduped; `genres` when Spotify still sends them, else `[]` |
| `searchTracks(q, { limit, offset })`, `searchArtists(q)` | the Personal tier's 10-a-page search, paged, never past offset 1000. `q` takes `artist:"…"`, `genre:"…"`, `year:2018-2024` |
| `createPlaylist({ name, description, public, collaborative })` | `POST /me/playlists` |
| `updatePlaylist(id, details)` | only the fields given |
| `addItems(id, uris, { position })` | 100 a call; the position moves along. Returns the snapshot id |
| `removeItems(id, uris, { snapshotId })` | every occurrence of each URI, 100 a call (`items: [{ uri }]`) |
| `reorderItems(id, { rangeStart, insertBefore, rangeLength, snapshotId })` | one move |
| `replaceItems(id, uris)` | exactly these, in order: the first 100 replace, the rest are added (every row's added date becomes now) |
| `unfollowPlaylist(id)` | `DELETE /me/library` with the playlist's URI: for one of the person's own, that deletes it from their library |
| `saveToLibrary(uris)`, `removeFromLibrary(uris)`, `libraryContains(uris)` | `/me/library`, 40 URIs a call |

### Errors

`SpotifyUserError` (http-kit's `HttpError`, with `spotifyMessage` and `reason`: the token endpoint's `invalid_grant`, a 429's `QUOTA_EXCEEDED`). `SpotifyAuthError` extends it for "sign in again": nothing stored, `invalid_grant`, a 401 after a refresh, a cancelled or timed-out sign-in. `needsSignIn(e)` and `isSpotifyUserError(e, status?)` narrow.

### The rest

`toUserTrack`, `toUserPlaylist`, `toPlaylistEntry`, `toUserArtist`, `toUserProfile`, `imageUrl` (the widest), `toUri(kind, idOrLink)`; `spotifyUserFromEnv(env)`, `isSpotifyClientId(v)`, `SPOTIFY_USER_ENV`; `memoryTokenStore()` for tests and scripts; `PLAYLIST_BATCH` (100), `LIBRARY_BATCH` (40), `ARTISTS_BATCH` (50), `SEARCH_PAGE` (10), `SEARCH_MAX_OFFSET` (1000).

## What Spotify changed, and what this follows

From Spotify's changelogs (February, March, May, July and December 2026):

- **Paths.** Playlist items moved from `/playlists/{id}/tracks` to `/items`, and an item's `track` became `item`. A new playlist is `POST /me/playlists`. Saves, removals and follows are `/me/library` with URIs.
- **Search** gives 10 results at most a page (5 by default).
- **Fields.** Track and artist popularity, artist followers, and the user's email, country and product are gone. Artist genres aren't promised, so read them as optional.
- **The Personal tier** (December 2026) has the batch reads back (`GET /artists?ids=`). It can read the items of other people's playlists when they're visible, but never Spotify's own editorial ones.

## Not here, on purpose

Playback control, podcasts and audiobooks beyond what a playlist holds, other users' profiles and playlists (removed for the Personal tier), the removed endpoints (recommendations, audio features, artist top tracks, browse), and the client-credentials flow (spotify-client).

## Working on it

```
npm run build       # ESM (dist/esm) + CommonJS (dist/cjs)
npm run typecheck
npm test            # build, then node --test (Node 22; on Node 20 run node --test dist/esm/*.test.js)
```

Tests run against `src/fake-fetch.test.ts`; nothing calls Spotify. The loopback tests use real sockets on 127.0.0.1.
