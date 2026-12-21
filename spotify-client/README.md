# @btkulka/spotify-client

Spotify Web API for Ben's apps: the client-credentials flow for public data, and user login with PKCE for the user's own library (below, [User login](#user-login-pkce)). Only the calls Ben's apps make:

- a token that is cached in memory, optionally persisted through a store the app hands in (album-choice-ranker uses localStorage), refreshed a minute before it expires, and requested once however many calls are waiting on it;
- a 401 refreshes the token and retries once; a 429 waits out `Retry-After` (up to 60 s, up to 5 times), and a longer wait fails at once with `SpotifyRateLimitError`, every call until then failing the same way without a request;
- search, one artist, albums in batches of 20, every track of a public playlist, and URL/URI/ID parsing;
- search by kind (tracks, albums, artists, playlists, podcasts, episodes) and lookups by ID, every result flattened into one `SpotifyItem` shape;
- **a search box** (`@btkulka/spotify-client/search`): type, filter by kind with chips, pick, so nobody pastes links. Plain DOM, styled by `search.css`.

It runs in Node and in the browser: global `fetch` (or one you pass in), no `node:*` imports, no `Buffer` (base64 is done by hand). A test checks the built files for that. No runtime dependencies. The search box needs a DOM; nothing in the main entry touches one.

```json
"dependencies": { "@btkulka/spotify-client": "file:../packages/spotify-client" }
```

## API

```ts
import { createSpotifyClient, parseSpotifyId, SpotifyApiError } from "@btkulka/spotify-client";

const spotify = createSpotifyClient({ clientId, clientSecret });

await spotify.search("artist song", { type: ["track", "artist"], limit: 20 }); // { tracks: SpotifyTrack[], artists: SpotifyArtist[] }
await spotify.getArtist("4Z8W4fKeB5YxbusRsdQVPb");   // raw artist object: followers.total, popularity, name…
await spotify.getAlbums(ids);                        // raw album objects, 20 per request, unknown IDs dropped
await spotify.getPlaylistTracks(url, (loaded, total) => {}); // { playlist: SpotifyPlaylistInfo, tracks: SpotifyTrack[] }
await spotify.testConnection();                      // true when the credentials get a token; never throws
await spotify.get("/artists/x/top-tracks", { market: "US" }); // any other GET, same token/401/429 handling
await spotify.searchItems("daft punk", { types: ["playlist", "album"], limit: 10, offset: 0 }); // { playlist: { items: SpotifyItem[], total, offset, hasMore }, album: {…} }
await spotify.getItem("album", "4m2880jivSbbyEGAKfITCa");  // SpotifyItem, or null when Spotify doesn't know it

parseSpotifyId("https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M?si=x", "playlist"); // "37i9dQZF1DXcBWIGoYBM5M"
parseSpotifyLink("spotify:album:4m2880jivSbbyEGAKfITCa");                 // { type: "album", id: "4m2880jivSbbyEGAKfITCa" }
```

`createSpotifyClient(options)`

| Option | Default | |
|---|---|---|
| `clientId`, `clientSecret` | required | Checked when the first token is needed, so a client can be created before the app knows whether it's configured. |
| `fetch` | global `fetch` | `(url, init) => Promise<{ ok, status, statusText?, headers?, text() }>`. Stubs need no `headers` or `json()`. |
| `timeoutMs` | 15 000 | Per request. |
| `refreshMarginMs` | 60 000 | Fetch a new token this long before expiry. |
| `tokenStore` | none | `{ load(): SpotifyToken \| null, save(token \| null) }`. Read when memory is empty, written on every new token, cleared (`save(null)`) on a 401 or `clearToken()`. Both calls are wrapped in try/catch. |
| `maxRateLimitRetries` | 5 | 429s one call may wait out. |
| `maxRetryAfterSeconds` | 60 | The longest wait sat out; Spotify asking for longer throws `SpotifyRateLimitError` (`until`, epoch ms) and nothing is sent till then. |
| `pageDelayMs` | 100 | Pause between playlist pages. |

Client methods: `getToken(): Promise<SpotifyToken>` (`{ accessToken, expiresAt }`), `getAccessToken(): Promise<string>`, `clearToken()`, `testConnection()`, `get<T>(path, query?)`, `search(q, { type?, limit? })`, `searchItems(q, { types?, limit?, offset?, market? })`, `getItem(type, id, { market? })`, `getArtist(id)`, `getAlbums(ids)`, `getPlaylistTracks(urlOrUriOrId, onProgress?)`.

Other exports: `parseSpotifyId(input, kind)` (`kind`: track, album, artist, playlist, show, episode; accepts `open.spotify.com` links including `/intl-xx/` and `/embed/`, `spotify:kind:id` URIs, and bare 22-character IDs; otherwise null), `parseSpotifyLink(input)` (the kind and ID from a link or URI; a bare ID gives null), `toTrack` / `toArtist` (the flatteners `search` uses), `toItem(type, raw)` (the one `searchItems` and `getItem` use), `SPOTIFY_SEARCH_TYPES`, `SPOTIFY_TYPE_LABELS` (`{ show: { one: "Podcast", many: "Podcasts" }, … }`), `SPOTIFY_TOKEN_URL`, `SPOTIFY_API_URL`, and the types `SpotifyItem`, `SpotifyItemPage`, `SpotifyItemSearchResult`, `SpotifySearchItemsOptions`, `SpotifySearchType`, `SpotifyTrack`, `SpotifyArtist`, `SpotifySearchResult`, `SpotifyPlaylistInfo`, `SpotifyArtistObject`, `SpotifyAlbumObject`, `SpotifyTrackObject`, `SpotifyImageObject`, `SpotifyToken`, `SpotifyTokenStore`, `SpotifyCredentials`, `SpotifyClientOptions`, `SpotifyClient`, `FetchLike`.

**Errors.** Everything throws `SpotifyApiError` with `status` (HTTP status; 0 for timeouts, network errors and missing credentials) and `body` (the parsed error JSON, or the text). Messages say what Spotify said: `Spotify auth failed (401): invalid_client: Invalid client`, `Spotify API error (404): Non existing id`, `Spotify request to api.spotify.com timed out after 15000ms`. `getPlaylistTracks` turns 404 into "Playlist not found. Make sure the playlist exists and is public." and 403 into "This playlist is private. Only public playlists are supported." An unparseable playlist link throws a plain `Error` before any request.

**Shapes.** `search` and `getPlaylistTracks` return candybar-manager's flattened `SpotifyTrack` / `SpotifyArtist` (snake_case: `album_image_url`, `release_year`, `external_url`…). `getArtist` and `getAlbums` return Spotify's own objects. Playlist items whose `track` is null are skipped; local files come through with `id: ""`.

## User login (PKCE)

For an app that works on the user's own library: their liked songs and their playlists. Authorization Code with PKCE, so the app holds only its client id, never a secret. The tokens live in a store the app hands in (Tidepool keeps them in its SQLite settings table); the client refreshes the access token a minute before it expires, saves a rotated refresh token when Spotify sends one, and signs out (`save(null)`) when Spotify refuses the refresh token.

```ts
import {
  authorizeUrl, createPkcePair, createSpotifyUserClient, exchangeCode, isSpotifySignInError, isSpotifyUnregisteredUserError, randomVerifier,
} from "@btkulka/spotify-client";

// 1. Sign in: keep the verifier and state until the callback.
const { verifier, challenge } = await createPkcePair();
const state = randomVerifier(43);
res.redirect(authorizeUrl({ clientId, redirectUri: "http://127.0.0.1:4801/api/spotify/callback", codeChallenge: challenge, state }));

// 2. The callback: check state, then trade the code for tokens.
const token = await exchangeCode({ clientId, redirectUri, code, codeVerifier: verifier });
store.save(token);

// 3. Calls as the user.
const me = createSpotifyUserClient({ clientId, tokenStore: store });
const liked = await me.savedTracks((loaded, total) => {});   // { addedAt, track: SpotifyLibraryTrack }[], newest first
const fresh = await me.newSavedTracks((s) => known.get(s.track.id) === s.addedAt); // { songs, total, reachedKnown }: only those liked since
const lists = await me.playlists();                          // SpotifyPlaylistSummary[]
const items = await me.playlistItems(listId);                // { addedAt, addedBy, isLocal, type, track, uri }[]
const made = await me.createPlaylist({ name: "Deep 124", description: "Kept by Tidepool" });
await me.addItems(made.id, uris);                            // 100 a request
await me.removeItems(made.id, uris, { snapshotId });          // every occurrence of each URI, 100 a request
await me.saveToLibrary(["spotify:track:…"]);                 // likes them (PUT /me/library, 40 a request; needs user-library-modify)
await me.removeFromLibrary(["spotify:track:…"]);             // unlikes them
await me.libraryContains(["spotify:track:…"]);               // [true], in the order asked
const artists = await me.getArtists(ids);                    // raw artist objects (genres), 50 a request
```

- **`createPkcePair(length = 64)`** gives `{ verifier, challenge }` (S256, WebCrypto). `randomVerifier(n)` is the verifier on its own (43–128 characters), also good for `state`; `pkceChallenge(verifier)` the challenge (RFC 7636's example is its test).
- **`authorizeUrl({ clientId, redirectUri, codeChallenge, state, scopes?, showDialog? })`**. `scopes` default to `SPOTIFY_PLAYLIST_SCOPES`: `user-library-read`, `playlist-read-private`, `playlist-read-collaborative`, `playlist-modify-private`, `playlist-modify-public`. The redirect URI must be registered in the app's Spotify dashboard. On a loopback address Spotify allows plain HTTP with the IP written out (`http://127.0.0.1:4801/...`, never `localhost`), and for PKCE any port as long as the path matches a registered loopback URI.
- **`exchangeCode({ clientId, redirectUri, code, codeVerifier })`** and **`refreshUserToken({ clientId, refreshToken })`** call the token endpoint and give a `SpotifyUserToken`: `{ accessToken, refreshToken, expiresAt, scope }`. A refresh that brings no new refresh token keeps the old one.
- **`createSpotifyUserClient({ clientId, tokenStore, fetch?, timeoutMs?, refreshMarginMs?, maxRateLimitRetries?, maxRetryAfterSeconds?, rateLimitedUntil?, onRateLimited?, attempts?, pageDelayMs? })`**. `tokenStore` is `{ load(), save(token | null) }`; either may return a promise. Every call: a 401 refreshes once and retries, a 429 waits out `Retry-After` (up to 60 s, 5 times), a 5xx is tried 3 times. Spotify asking for a longer wait (after too many calls it can be hours) throws `SpotifyRateLimitError` (`isSpotifyRateLimitError`; `until` is when it takes calls again), and every call before then throws the same without a request, since calling early only keeps the app limited. `onRateLimited(until)` hears of each such wait and `rateLimitedUntil` hands one back after a restart; `rateLimitedUntil()` says whether the client is waiting. A timeout or network failure is tried again only for a GET: a write may have landed, so it is never sent twice.
- Methods: `getToken()`, `isSignedIn()`, `signOut()`, `request(method, path, { query, body })` and `get(path, query)` for anything else, `me()`, `recentlyPlayed({ after?, limit? })` (the latest 50 plays at most, which is all Spotify keeps there; needs `user-read-recently-played`; `cursor` is the `after` for next time), `savedTracks(onProgress?)`, `newSavedTracks(known, onProgress?)` (the liked songs newer than the first one `known` says the app has: Spotify lists them newest first, so a library read before costs a request or two; `total` is Spotify's count of them all, `reachedKnown` false when the whole list was read), `playlists(onProgress?)`, `getPlaylist(id)` (null when unknown), `playlistItems(id, onProgress?)`, `createPlaylist({ name, description?, public?, collaborative? })` (private by default), `updatePlaylist(id, { name?, description?, public?, collaborative? })`, `addItems(id, uris, { position? })`, `removeItems(id, uris, { snapshotId? })`, `getArtists(ids)`, `getTracks(ids)`, `saveToLibrary(uris)` and `removeFromLibrary(uris)` (liking and unliking; `/me/library`, which took over from `/me/tracks` for saving in February 2026; needs `SPOTIFY_LIBRARY_MODIFY_SCOPE`, `user-library-modify`, which `SPOTIFY_PLAYLIST_SCOPES` leaves out), `libraryContains(uris)`. Lists follow Spotify's `next` link; batch calls drop malformed and repeated ids.
- **Sign-in errors.** No saved token, or a refresh token Spotify refused (`invalid_grant`), throws `SpotifySignInError` (a `SpotifyApiError` with status 401); `isSpotifySignInError(e)` tells it apart, which is the app's cue to show Sign in again. A wrong client id or a Spotify outage is an ordinary `SpotifyApiError`, and the token stays. Spotify's 403 "the user may not be registered" (an app in development mode whose User Management list doesn't have the account that signed in, or whose owner has no Premium) is one too; `isSpotifyUnregisteredUserError(e)` tells it apart, since its fix is in the dashboard, not a new sign-in.
- **Shapes**, camelCase like `SpotifyItem`: `SpotifyLibraryTrack` (`id`, `uri`, `name`, `artists` with ids, `albumId`, `albumName`, `albumImageUrl`, `releaseDate` and `releaseDatePrecision` as Spotify gives them, `durationMs`, `explicit`, `isrc`, `isLocal`, `isPlayable`, `url`; local files have `id: ""`), `SpotifyPlaylistSummary` (`id`, `uri`, `name`, `description`, `ownerId`, `ownerName`, `public`, `collaborative`, `snapshotId`, `trackCount`, `imageUrl`, `url`), `SpotifyUserProfile` (`id`, `accountId`, `name`, `uri`, `url`, `imageUrl`). `toLibraryTrack` and `toPlaylistSummary` are the flatteners.

**Spotify's 2026 changes** (Personal tier, which was Development Mode): playlists are made with `POST /me/playlists` (no longer `/users/{id}/playlists`), and a playlist's contents are `/playlists/{id}/items`, where each entry holds `item` (the old `track` is read as a fallback) and a removal sends `{ items: [{ uri }] }`. A playlist's count is `items.total`. Tracks no longer carry `popularity` and artists no longer carry `popularity` or `followers`; genres, release dates and `added_at` are still there. The batch lookups (`/artists?ids=`, `/tracks?ids=`, `/albums?ids=`) came back in December 2026. A Personal-tier app's owner needs Premium, and only users added in the dashboard (5) can sign in.

## Search by kind

`searchItems(query, options)` is `GET /search` for any of the six kinds (Spotify calls podcasts "shows"), one page per kind asked for, each result flattened into a `SpotifyItem`:

| Field | |
|---|---|
| `type`, `id`, `uri`, `url`, `name` | always |
| `subtitle` | the line under the name: "Daft Punk, Pharrell Williams · Random Access Memories" (track), "Daft Punk" (album), "12M followers" (artist), "By Red Franzen" (playlist), the publisher (podcast), "17 Mar 2026" (episode) |
| `meta` | short text for the end of a row: "4:08", "Single · 2013", "50 tracks", "2 episodes", "34 min"; empty when there's nothing |
| `imageUrl`, `coverUrl` | the smallest image at least 64 px wide (thumbnails) and the largest |
| per kind | `artists`, `album`, `albumType`, `releaseDate`, `durationMs`, `trackCount`, `owner`, `followers`, `genres`, `publisher`, `episodeCount`, `explicit`, `popularity` where Spotify gives them |

Options: `types` (default all six), `limit` per kind (1–50, default 10), `offset` (Spotify stops at 1000), `market`. A page is `{ items, total, offset, hasMore }`. Spotify pads some pages (playlists especially) with nulls; they're dropped, so a page can be shorter than `limit` and still have more. A blank query answers `{}` without a request. `getItem(type, id)` fetches one by ID (a playlist with only the fields an item shows, not its first 100 tracks) and gives null for an ID Spotify doesn't know.

## The search box

```ts
import { mountSpotifySearch } from "@btkulka/spotify-client/search";
import "@btkulka/spotify-client/search.css";

const box = mountSpotifySearch(document.getElementById("spotify")!, {
  source: spotify,                          // a SpotifyClient, or { searchItems, getItem? } that asks your backend
  types: ["album", "playlist"],             // the kinds this box offers; default all six
  onSelect: (item) => save(item.url),       // a SpotifyItem
});
```

It draws a search field, a row of chips (All and one per kind; none when the box offers one kind) and a results list that opens under them: under All, a few of each kind with See all; with one kind, a page with More. Arrow keys move through the results, Enter picks, Escape closes. A pasted Spotify link of a kind it offers picks that item straight away (through `source.getItem`; without one, a bare item with no name); a link of another kind says what it takes. Results are cached per query and chip, so switching chips back is instant. The list ends with "Results from Spotify" and the logo, as Spotify's design guidelines ask (`attribution: false` drops it).

| Option | Default | |
|---|---|---|
| `source` | required | `searchItems(query, { types, limit, offset, market })`, optionally `getItem(type, id)`. A SpotifyClient fits as it is. An app whose key lives in a backend (an Electron main process) passes an object that calls it. |
| `onSelect(item)` | required | What was picked. |
| `types` | all six | The kinds offered: the box's filter. |
| `type` | `"all"` | The chip chosen at the start. |
| `input` | none | Use a field the page already has. The chips and list go in the container (put it just under the field); the field keeps its own look and listeners, and the box only takes Enter, Escape and the arrows while its list is open. |
| `ignore(text)` | none | Text the box leaves alone, e.g. links of another service the page reads itself. |
| `fillOnSelect` | true for its own field, false for one passed in | Put the picked item's name in the field. |
| `describeError(err)` | the error's message | A sentence, or `{ message, action: { label, run } }` for a button (Connect Spotify). |
| `placeholder`, `label` | "Search Spotify" / "Search Spotify playlists" | The drawn field's placeholder and accessible name. |
| `limit`, `previewLimit` | 10, 4 | Results per page with one kind; per kind under All. |
| `market`, `debounceMs`, `minLength`, `attribution` | none, 250, 2, true | |

It returns `{ element, input, type, setTypes(types), setType(type), search(text), clear(), close(), focus(), destroy() }`.

**Styling.** `search.css` reads `--sps-*` variables, set anywhere above the box (on `:root` to match the app): `--sps-font`, `--sps-field`, `--sps-bg` (the list), `--sps-hover`, `--sps-line`, `--sps-ink`, `--sps-ink-2`, `--sps-ink-3`, `--sps-accent`, `--sps-accent-ink`, `--sps-accent-soft`, `--sps-danger`, `--sps-radius`, `--sps-radius-panel`, `--sps-shadow`, `--sps-thumb`, `--sps-panel-max-height`. Unset, they fall back to ui-kit's `--ui-*` tokens, then to a dark look with Spotify green. Track Lab maps them to its own tokens in `styles.css`.

**React.** Mount it from an effect:

```tsx
const ref = useRef<HTMLDivElement>(null);
useEffect(() => {
  const box = mountSpotifySearch(ref.current!, { source: spotify, types: ["album"], onSelect });
  return () => box.destroy();
}, []);
return <div ref={ref} />;
```

**TypeScript with `moduleResolution: "node"`** (which ignores `exports`): `typesVersions` maps `@btkulka/spotify-client/search` to its types, so Track Lab's `tsc` finds them. Bundlers (Vite, electron-vite) resolve both subpaths through `exports`.

**Used by** Track Lab (candybar-manager): Find and buy's "Add a playlist" field and the Claude skills page's Source a playlist search playlists through its `spotify-search` IPC action (`search_spotify` over MCP).

## Replaces

| Repo | File | What | Replaced by |
|---|---|---|---|
| nhi-dashboard | `src/platforms.js` | `spotifyToken` (L64–73), `spotifyFollowers` (L74–80), and the Spotify use of `fetchJson` (L39–60) | `createSpotifyClient({ …, fetch, timeoutMs: 10000 }).getArtist(id)` |
| nhi-dashboard | `src/platforms.js` | the URL regex in `spotifyArtistId` (L32–37) | `parseSpotifyId(artist_url, "artist")` (keep the raw `artist_id` branch) |
| candybar-manager | `src/lib/spotify.ts` | the whole file: `tokenCache`/`getAccessToken`, `fetchWithTimeout`, `searchSpotify`, `mapTrack`/`mapArtist`, `parseSpotifyPlaylistUrl`, `getPlaylistTracks`, `testSpotifyConnection`, the types | `client.search`, `client.getPlaylistTracks`, `client.testConnection`, `parseSpotifyId`, the exported types |
| album-choice-ranker | `src/utils/spotify.ts` | `getAccessToken`, `getCachedAuth`, `clearAuth`, `fetchAlbumsBatch` (keep `hasCredentials`: it reads the Vite env) | a client with a localStorage `tokenStore`; `client.getAlbums`, `client.clearToken` |
| album-choice-ranker | `src/types.ts` | `SpotifyAuth`, `SpotifyAlbumData` | `SpotifyToken` (same two fields), `SpotifyAlbumObject` (a superset) |

Checked and not copies: nhi/nhi-website (`content.js`, `PlatformIcon.jsx`, `LinkList` tests, design-system files: profile links and icons), clipdrift `src/renderer/utils/normalization.ts` (a comment about streaming loudness), nhi/nhi-album-art-gen `GenerationDetail.tsx` (a 3000×3000 cover preset labelled Spotify), nhi-dashboard `src/publicstats.js` / `src/browserstats.js` (read the public artist page and a driven Chrome, not the Web API), album-choice-ranker `src/utils/parsing.ts` (`parseSpotifyLine` pulls several `spotify:album:` / `spotify:artist:` URIs out of a CSV line: app-specific, stays).

## Migrating

### candybar-manager (Electron main, CommonJS through electron-vite)

`externalizeDepsPlugin()` leaves the package external, so main `require`s `dist/cjs` at runtime.

1. Add the dependency. Point the imports in `src/main.ts` (L20), `src/lib/jobQueue/jobs/libraryCheck.ts` (L3) and `src/lib/musicLibraryCheck.ts` (L10, type only) at the package.
2. The old module kept one token for whatever credentials came first. Keep one client per credential pair instead:
   ```ts
   import { createSpotifyClient, type SpotifyClient, type SpotifyCredentials } from "@btkulka/spotify-client";
   let spotify: { key: string; client: SpotifyClient } | null = null;
   function spotifyFor(c: SpotifyCredentials): SpotifyClient {
     const key = `${c.clientId}\n${c.clientSecret}`;
     if (spotify?.key !== key) spotify = { key, client: createSpotifyClient(c) };
     return spotify.client;
   }
   ```
   Then `searchSpotify(q, creds)` → `spotifyFor(creds).search(q)`, `getPlaylistTracks(url, creds, onProgress)` → `spotifyFor(creds).getPlaylistTracks(url, onProgress)`, `testSpotifyConnection(creds)` → `spotifyFor(creds).testConnection()`.
3. Delete `src/lib/spotify.ts`. `SpotifyTrack`, `SpotifySearchResult`, `SpotifyCredentials` and `SpotifyPlaylistInfo` keep their field names.

Watch for:
- The package doesn't log. The old file logged auth/search failures and the playlist summary through `createScopedLogger('Spotify')`; log at the call site if you still want those lines.
- Error text changed from `Spotify search failed: <raw body>` to `Spotify API error (status): <message>`; anything matching the old strings breaks.
- A 401 now refreshes the token and retries once (before: cleared the cache and threw). 429 handling now covers every call, not only playlist pages.
- `/intl-xx/` share links now parse; before they were "Invalid Spotify playlist URL".
- Local files in a playlist get `id: ""` (before: `null` despite the `string` type).

### nhi-dashboard (CommonJS, Node; tests inject `fetch`)

In `src/platforms.js`:

```js
const { createSpotifyClient, parseSpotifyId } = require('@btkulka/spotify-client');

function spotifyArtistId(c) {
  const raw = (c.spotify.artist_id || '').trim();
  if (raw) return raw;                               // raw IDs pass through, as before
  return parseSpotifyId(c.spotify.artist_url, 'artist');
}

async function spotifyFollowers(fetchImpl, c) {
  const id = spotifyArtistId(c);
  if (!id) throw new Error('Spotify artist_id or artist_url is missing or malformed.');
  const spotify = createSpotifyClient({
    clientId: c.spotify.client_id, clientSecret: c.spotify.client_secret, fetch: fetchImpl, timeoutMs: 10000,
  });
  const artist = await spotify.getArtist(id);
  return { spotify_followers: artist.followers ? artist.followers.total : null, meta: { name: artist.name, popularity: artist.popularity } };
}
```

Delete `spotifyToken`. Delete `fetchJson` once SoundCloud has moved to `@btkulka/soundcloud-client` too. A client per sync is fine here: syncs are rare and the tests pass a different `fetch` each time.

Watch for:
- `tests/platforms.test.js` stubs keep working: the package reads only `ok`, `status`, `statusText` and `text()`, and `headers` is optional. The artist URL is still exactly `…/v1/artists/<id>`.
- `errors.spotify` text gains a prefix: `Spotify auth failed (401): invalid_client: Invalid client` where it was `invalid_client`. The test's `/invalid_client/` still matches; the UI and MCP show the longer text.
- `parseSpotifyId` also accepts `spotify:artist:` URIs and localized links, like the old regex; it rejects a bare string in `artist_url` that isn't 22 characters (the old regex rejected those too).

### album-choice-ranker (Vite + React, browser)

`src/utils/spotify.ts` shrinks to:

```ts
import { createSpotifyClient, type SpotifyToken } from '@btkulka/spotify-client';

const STORAGE_KEY_AUTH = 'spotify_auth';
const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID || '';
const CLIENT_SECRET = import.meta.env.VITE_SPOTIFY_CLIENT_SECRET || '';

export function hasCredentials(): boolean { /* unchanged */ }

const client = createSpotifyClient({
  clientId: CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  refreshMarginMs: 5 * 60 * 1000, // the old 5-minute buffer
  tokenStore: {
    load: () => JSON.parse(localStorage.getItem(STORAGE_KEY_AUTH) ?? 'null') as SpotifyToken | null,
    save: (t) => (t ? localStorage.setItem(STORAGE_KEY_AUTH, JSON.stringify(t)) : localStorage.removeItem(STORAGE_KEY_AUTH)),
  },
});

export const clearAuth = (): void => client.clearToken();
export const fetchAlbums = (ids: string[]) => client.getAlbums(ids);
```

In `src/hooks/useSpotify.ts`, replace `const auth = await getAccessToken(); … fetchAlbumsBatch(albumIds, auth.accessToken)` with `fetchAlbums(albumIds)`. Replace `SpotifyAuth`/`SpotifyAlbumData` in `src/types.ts` with the package's `SpotifyToken`/`SpotifyAlbumObject` (or alias them).

Watch for:
- `import.meta.env` stays in the app; the package never reads env.
- The localStorage key and value shape (`{ accessToken, expiresAt }`) are unchanged, so tokens already saved keep working.
- A 401 now refreshes once and retries instead of throwing `Token expired`.
- Token failures read `Spotify auth failed (400): invalid_client: Invalid client secret` instead of only the `error_description`.
- The package lives outside the app folder and isn't pre-bundled (it is plain ESM, so it doesn't need to be). If the dev server refuses to serve it, allow the folder: `server: { fs: { allow: [searchForWorkspaceRoot(process.cwd()), '../packages/spotify-client'] } }`.

## Develop

The user-login calls are tested with a stubbed fetch in `src/user.test.ts`. `npm run build` (tsc for ESM and CJS, then `scripts/assets.mjs` copies `search.css` into `dist`), `npm run typecheck`, `npm test` (builds, then runs `dist/esm/**/*.test.js` on `node:test`; stubbed fetch, no network). The search box has no DOM test here (node:test has no DOM); it was checked in Chrome against the live API and in Track Lab.
