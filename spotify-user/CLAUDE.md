# spotify-user

Spotify as a signed-in person for Ben's apps: PKCE sign-in (anywhere, plus a Node loopback catcher), refresh tokens in a store the app hands in, and the user calls on the Personal tier's paths. README.md is the reference.

Built 2026-12-14 for Spotify Hub (`/Users/benkulka/source/spotify-hub`, Ben's personal playlist hub with dynamic playlists), as the plan's first step: spotify-client only does client credentials, and a person's library, listening history and playlist writes need a sign-in that other Spotify apps of his can share.

## Brief

- A shared `@btkulka/spotify-user` like the other clients: dual ESM+CJS, http-kit for the fetch plumbing, browser-safe main entry, node:test tests against a fake fetch, a typed error, a Benhäus credential adapter (one field, `clientId`; PKCE has no secret).
- spotify-client's ID parsing is reused (`toUri` wraps `parseSpotifyId`), not copied.
- Never call the real API with credentials to test.

## Build on the shared packages (BPM)

Depends on `@btkulka/http-kit` (request, retries with Retry-After, HttpError, form encoding) and `@btkulka/spotify-client` (`parseSpotifyId`). Keep it free of app paths, settings and secrets: the app passes the client ID and the token store in. Packages load from `dist/`: `npm run build` here after a change.

## Icon

`icon.svg`: designed on Claude Design in the Benhäus app-icon style, tinted for the personal vertical (a person and a note), on the [Spotify Hub icons](https://claude.ai/artifact/4SLyBpzQ8DEBmXkhvDMkjd) canvas.

## State

- `src/pkce.ts`: verifier, S256 challenge, authorize URL, `readCallback`, `exchangeCode`, `refreshToken` (keeps the old refresh token when none comes back; `invalid_grant` → `SpotifyAuthError`), `SPOTIFY_USER_SCOPES`.
- `src/loopback.ts`: `signInWithLoopback` on 127.0.0.1:43117 (falls back to a free port), `/callback`.
- `src/client.ts`: the client, token single-flight, one refresh on a 401, the calls.
- `src/flatten.ts`, `src/types.ts`: the shapes (`item ?? track`, `items.total ?? tracks.total`).
- `src/errors.ts`: `SpotifyUserError`, `SpotifyAuthError`.
- `src/credential.ts`: the credential helpers.
- Tests: 45, all passing (2026-12-14).

Decisions:

- The paths and fields follow Spotify's changelogs through December 2026. That month, Development Mode became the Personal tier and got the batch reads back; playlist items are `/items`, with `item` in place of `track`; search is 10 a page; popularity and followers are gone; genres are optional.
- Removing by URI removes every occurrence (the new DELETE takes `items: [{ uri }]`, no positions), so an app that dedupes removes a URI and puts one copy back.

Left out on purpose: playback, other users' data, the removed endpoints, client credentials (spotify-client).
