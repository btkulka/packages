# @btkulka/reccobeats-client

[ReccoBeats](https://reccobeats.com) for Ben's apps: the audio features Spotify stopped giving new apps in November 2024 (tempo, key and mode, energy, danceability, valence and the rest), and track data with the popularity Spotify took off its own track objects in February 2026. Everything is looked up by Spotify track ID. ReccoBeats' public API needs no key.

It also names keys and places them on the Camelot wheel, which is how DJs read them: a pitch class and mode become "F♯ minor" or "11A", a code is parsed back, and the keys that mix with one are listed.

Built on `@btkulka/http-kit`: a per-attempt timeout, the caller's AbortSignal, a 429 waits out Retry-After, and a 5xx or a dropped connection backs off and is tried again. Browser-safe: no `node:*` imports, no Buffer (a test checks the built files). ESM and CommonJS builds.

```json
"dependencies": { "@btkulka/reccobeats-client": "file:../packages/reccobeats-client" }
```

```ts
import { createReccoBeatsClient, camelot, keyName } from "@btkulka/reccobeats-client";

const recco = createReccoBeatsClient();
const features = await recco.audioFeatures(spotifyIds);    // Map<spotifyId, ReccoBeatsAudioFeatures>
const f = features.get("3n3Ppam7vgaVa1iaRUc9Lp");          // { tempo: 148.114, key: 1, mode: 1, energy: 0.918, … }
keyName(f.key, f.mode);                                    // "D♭ major"
camelot(f.key, f.mode);                                    // "3B"
const tracks = await recco.tracks(spotifyIds);             // Map<spotifyId, ReccoBeatsTrack>: popularity 61, isrc, …
```

## Lookups

`createReccoBeatsClient({ fetch?, baseUrl?, timeoutMs?, attempts?, baseDelayMs?, batchDelayMs? })`. Defaults: `https://api.reccobeats.com/v1`, 15 s a try, 4 tries, a 1 s first backoff, and 150 ms between batches to go easy on a free API.

- **`audioFeatures(spotifyIds, { signal?, onProgress? })`** is `GET /audio-features?ids=`. Each `ReccoBeatsAudioFeatures` has `spotifyId`, `reccobeatsId` (ReccoBeats' UUID), `isrc`, `tempo` (BPM; null for 0), `key` (pitch class 0–11, null for -1), `mode` (1 major, 0 minor), and `energy`, `danceability`, `valence`, `acousticness`, `instrumentalness`, `liveness`, `speechiness` (0–1, as Spotify's were) and `loudness` (dB). The tempo is the analyser's: a half- or double-time reading happens, so a BPM rule should offer both.
- **`tracks(spotifyIds, { signal?, onProgress? })`** is `GET /track?ids=`. Each `ReccoBeatsTrack` has `spotifyId`, `reccobeatsId`, `title`, `artists` (`{ reccobeatsId, name, spotifyId }`), `durationMs`, `isrc`, `popularity` (Spotify's 0–100 as ReccoBeats last read it) and `availableCountries`.

Both take up to 40 IDs a request (`RECCOBEATS_MAX_IDS`; ReccoBeats refuses more) and split longer lists. Malformed and repeated IDs are dropped first, so nothing at all to ask makes no request. ReccoBeats answers only for the tracks it knows, naming each one's Spotify track in `href` (`spotifyIdFromHref` reads it), so the answer is a `Map` keyed by Spotify ID: a track it doesn't know is simply not in it, and an answer for a track that wasn't asked about is dropped. `onProgress(done, total)` runs after each batch.

A failure throws `ReccoBeatsError`, an http-kit `HttpError` (so `status`, `body`, `url`, `kind`) whose message is ReccoBeats' own: `ReccoBeats /audio-features failed (400): size must be between 1 and 40`. A 4xx is never retried.

## Keys and the Camelot wheel

| | |
|---|---|
| `keyName(key, mode)` | "F♯ minor", "D♭ major"; null for an unknown key |
| `keyShortName(key, mode)` | "F♯m", "D♭" |
| `camelot(key, mode)` | "11A", "3B" (C major is 8B, A minor 8A) |
| `parseCamelot(code)` | `{ key, mode }` from "8a" or " 12B "; null for anything else |
| `normalizeCamelot(code)` | "12b" → "12B"; null when it isn't a code |
| `camelotNeighbors(code)` | what mixes with it: itself, a step either way on its ring, and the same number on the other ring (`"8A"` → `["8A", "7A", "9A", "8B"]`) |
| `CAMELOT_CODES` | all 24, in wheel order: 1A, 1B, 2A … 12B |
| `MAJOR_NAMES`, `MINOR_NAMES` | pitch classes as written for each mode (D♭ major, C♯ minor) |

## Used by

- **Tidepool** (`playlist-rules`): BPM, key and energy for rules over liked songs, popularity in place of Spotify's, all cached per track in its SQLite.

## Develop

`npm run build` (ESM and CJS), `npm run typecheck`, `npm test` (builds, then `node --test` on `dist/`; a stubbed fetch, no network). The lookups were checked against the live API on 2026-12-20: both endpoints take Spotify IDs and refuse more than 40.
