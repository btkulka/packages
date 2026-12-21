// Spotify's user login: Authorization Code with PKCE (no client secret), the refresh token kept
// in a store the app hands in, and the calls a signed-in app makes on the user's own library:
// liked songs, their playlists and a playlist's items (with when each was added), making a
// playlist, adding and removing items, liking and unliking (the library endpoints), and artists
// and tracks in batches.
//
// The endpoints are the ones Spotify's Personal tier (once Development Mode) serves since its
// February 2026 changes: /me/playlists to make a playlist, /playlists/{id}/items for a
// playlist's contents (each entry's `item`, the old `track` as a fallback), and the batch
// lookups December 2026 gave back, and /me/library (URIs, 40 a request) in place of /me/tracks
// for saving and removing. Browser-safe like the rest of the package: WebCrypto for the
// PKCE challenge, no node:* imports, no Buffer.

import {
  SpotifyApiError,
  SpotifyRateLimitError,
  base64Bytes,
  defaultFetch,
  errorFrom,
  retryAfterSeconds,
  send,
  sleep,
  type FetchLike,
  type FetchLikeInit,
} from "./http.js";
import { SPOTIFY_TOKEN_URL, buildUrl, type QueryValue } from "./client.js";
import type { SpotifyArtistObject, SpotifyImageObject } from "./types.js";

export const SPOTIFY_AUTHORIZE_URL = "https://accounts.spotify.com/authorize";

/** The scopes a playlist manager needs: read liked songs, read and change the user's playlists. */
export const SPOTIFY_PLAYLIST_SCOPES: readonly string[] = [
  "user-library-read",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-private",
  "playlist-modify-public",
];

/** The scope liking and unliking songs needs (saveToLibrary, removeFromLibrary): add it to the scopes an app asks for. */
export const SPOTIFY_LIBRARY_MODIFY_SCOPE = "user-library-modify";

/** What /me/library takes: a Spotify URI of a kind it saves. */
const LIBRARY_URI = /^spotify:(track|album|episode|show|audiobook|artist|user|playlist):[A-Za-z0-9]+$/;

/** A signed-in user's tokens. `expiresAt` is when the access token stops working (epoch ms). */
export interface SpotifyUserToken {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  /** The scopes Spotify granted, space-separated. */
  scope: string;
}

/**
 * Where the app keeps the user's tokens (a database row, a file, localStorage). Either call may
 * return a promise. `save(null)` means signed out: the refresh token was refused or signOut() ran.
 */
export interface SpotifyUserTokenStore {
  load(): SpotifyUserToken | null | undefined | Promise<SpotifyUserToken | null | undefined>;
  save(token: SpotifyUserToken | null): void | Promise<void>;
}

/** Thrown when there is no usable sign-in: nothing saved, or Spotify refused the refresh token. */
export class SpotifySignInError extends SpotifyApiError {
  constructor(message: string, body?: unknown, options?: { cause?: unknown }) {
    super(401, message, body, options);
    this.name = "SpotifySignInError";
  }
}

/** True for a SpotifySignInError: the app should send the user through sign-in again. */
export function isSpotifySignInError(err: unknown): err is SpotifySignInError {
  return err instanceof SpotifySignInError;
}

/**
 * True for Spotify's 403 "Check settings on https://developer.spotify.com/dashboard, the user may not be registered":
 * the app is in development mode and the account that signed in isn't on its User Management list (or the app's
 * owner has no Premium). Signing in again doesn't help; the fix is in the dashboard, and the token stays good.
 */
export function isSpotifyUnregisteredUserError(err: unknown): err is SpotifyApiError {
  return err instanceof SpotifyApiError && err.status === 403 && /not be registered|not registered/i.test(`${err.message} ${JSON.stringify(err.body ?? "")}`);
}

// ---------- PKCE ----------

const VERIFIER_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";

export interface PkcePair {
  /** Kept by the app until the callback, then sent with the code. */
  verifier: string;
  /** Sent in the authorize URL. */
  challenge: string;
}

function webCrypto(): Crypto {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c?.getRandomValues || !c.subtle) {
    throw new SpotifyApiError(0, "No WebCrypto in this runtime (Node 20+ or a secure browser page is needed for PKCE).");
  }
  return c;
}

/** Random text of `length` characters (43–128) from the alphabet PKCE allows, also good for `state`. */
export function randomVerifier(length = 64): string {
  const n = Math.min(128, Math.max(43, Math.floor(length)));
  const bytes = webCrypto().getRandomValues(new Uint8Array(n));
  let out = "";
  // 66 characters: only bytes below 198 (3 × 66) are used, so every character is equally likely.
  for (let i = 0; out.length < n; i++) {
    if (i >= bytes.length) {
      webCrypto().getRandomValues(bytes);
      i = 0;
    }
    const b = bytes[i]!;
    if (b < 198) out += VERIFIER_CHARS[b % 66];
  }
  return out;
}

/** base64url(SHA-256(verifier)), the S256 challenge. */
export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await webCrypto().subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Bytes(new Uint8Array(digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createPkcePair(length = 64): Promise<PkcePair> {
  const verifier = randomVerifier(length);
  return { verifier, challenge: await pkceChallenge(verifier) };
}

export interface AuthorizeUrlOptions {
  clientId: string;
  /** Registered in the app's Spotify dashboard. A loopback one is `http://127.0.0.1:<port>/<path>`; `localhost` is refused. */
  redirectUri: string;
  /** The PKCE challenge (createPkcePair). */
  codeChallenge: string;
  /** Echoed back to the callback; check it there. */
  state: string;
  /** Default SPOTIFY_PLAYLIST_SCOPES. */
  scopes?: readonly string[];
  /** Ask again even when the user already approved the app (to switch accounts). */
  showDialog?: boolean;
}

/** Where to send the user to sign in. */
export function authorizeUrl(o: AuthorizeUrlOptions): string {
  const params = new URLSearchParams({
    client_id: o.clientId.trim(),
    response_type: "code",
    redirect_uri: o.redirectUri,
    code_challenge_method: "S256",
    code_challenge: o.codeChallenge,
    state: o.state,
    scope: (o.scopes ?? SPOTIFY_PLAYLIST_SCOPES).join(" "),
  });
  if (o.showDialog) params.set("show_dialog", "true");
  return `${SPOTIFY_AUTHORIZE_URL}?${params.toString()}`;
}

interface TokenCallOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
}

async function tokenCall(fields: Record<string, string>, previousRefresh: string | null, o: TokenCallOptions): Promise<SpotifyUserToken> {
  const r = await send(
    o.fetch ?? defaultFetch(),
    SPOTIFY_TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    },
    o.timeoutMs ?? 15_000,
  );
  if (!r.res.ok) {
    const err = errorFrom("Spotify auth failed", r);
    const code = (r.json as { error?: unknown } | undefined)?.error;
    // A refused refresh token or code means signing in again; a 5xx or a bad client id doesn't.
    if (code === "invalid_grant") throw new SpotifySignInError(`${err.message}. Sign in to Spotify again.`, err.body, { cause: err });
    throw err;
  }
  const j = (r.json ?? {}) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; scope?: unknown };
  if (typeof j.access_token !== "string" || !j.access_token) {
    throw new SpotifyApiError(r.res.status, "Spotify did not return an access token.", r.json ?? r.text);
  }
  // Spotify may rotate the refresh token; when it sends none, the old one stays good.
  const refreshToken = typeof j.refresh_token === "string" && j.refresh_token ? j.refresh_token : previousRefresh;
  if (!refreshToken) throw new SpotifyApiError(r.res.status, "Spotify did not return a refresh token.", r.json ?? r.text);
  const expiresIn = typeof j.expires_in === "number" && j.expires_in > 0 ? j.expires_in : 3600;
  return {
    accessToken: j.access_token,
    refreshToken,
    expiresAt: Date.now() + expiresIn * 1000,
    scope: typeof j.scope === "string" ? j.scope : "",
  };
}

/** The callback's `code` and the kept verifier, for the user's first tokens. */
export function exchangeCode(
  o: { clientId: string; redirectUri: string; code: string; codeVerifier: string } & TokenCallOptions,
): Promise<SpotifyUserToken> {
  return tokenCall(
    {
      grant_type: "authorization_code",
      code: o.code,
      redirect_uri: o.redirectUri,
      client_id: o.clientId.trim(),
      code_verifier: o.codeVerifier,
    },
    null,
    o,
  );
}

/** A new access token from a refresh token. A refused one throws SpotifySignInError. */
export function refreshUserToken(o: { clientId: string; refreshToken: string } & TokenCallOptions): Promise<SpotifyUserToken> {
  return tokenCall({ grant_type: "refresh_token", refresh_token: o.refreshToken, client_id: o.clientId.trim() }, o.refreshToken, o);
}

// ---------- shapes ----------

export interface SpotifyUserProfile {
  id: string;
  /** Spotify's newer id for linking accounts (May 2026), when it sends one. */
  accountId: string | null;
  name: string;
  uri: string;
  url: string;
  imageUrl: string | null;
}

/** A track as the library calls give it, flattened. Local files have `id: ""` and `isLocal: true`. */
export interface SpotifyLibraryTrack {
  id: string;
  uri: string;
  name: string;
  artists: { id: string; name: string }[];
  albumId: string;
  albumName: string;
  albumImageUrl: string | null;
  /** As Spotify gives it: "2013-05-20", "2013-05" or "2013". Empty when unknown. */
  releaseDate: string;
  releaseDatePrecision: "day" | "month" | "year" | "";
  durationMs: number;
  explicit: boolean;
  isrc: string | null;
  isLocal: boolean;
  /** False when Spotify says the track can't be played (relinking aside). Null when it didn't say. */
  isPlayable: boolean | null;
  url: string;
}

export interface SpotifySavedTrack {
  /** When the user liked it, ISO. */
  addedAt: string;
  track: SpotifyLibraryTrack;
}

export interface SpotifyPlay {
  /** When Spotify logged the play, ISO. */
  playedAt: string;
  track: SpotifyLibraryTrack;
  /** What it was played from ("spotify:playlist:…", an album, an artist), when Spotify says. */
  context: string | null;
}

export interface SpotifyPlaylistItem {
  /** When it was added, ISO; null for some very old playlists. */
  addedAt: string | null;
  /** Who added it (a user id); null when Spotify doesn't say. */
  addedBy: string | null;
  isLocal: boolean;
  /** "track", "episode", or "" for an entry with nothing playable behind it. */
  type: "track" | "episode" | "";
  /** The track, for a track entry; null for an episode or an empty entry. */
  track: SpotifyLibraryTrack | null;
  /** The entry's URI, whatever it holds: what removeItems takes. */
  uri: string;
}

export interface SpotifyPlaylistSummary {
  id: string;
  uri: string;
  name: string;
  description: string;
  ownerId: string;
  ownerName: string;
  public: boolean | null;
  collaborative: boolean;
  snapshotId: string;
  trackCount: number;
  imageUrl: string | null;
  url: string;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function images(v: unknown): SpotifyImageObject[] {
  return Array.isArray(v) ? (v.filter((x) => x && typeof (x as SpotifyImageObject).url === "string") as SpotifyImageObject[]) : [];
}

/** The smallest image at least 64 px wide, else the first. */
function thumb(list: SpotifyImageObject[]): string | null {
  if (list.length === 0) return null;
  const sized = list.filter((i) => typeof i.width === "number" && i.width! >= 64).sort((a, b) => a.width! - b.width!);
  return (sized[0] ?? list[0])!.url;
}

/** Flattens a Web API track object (from /me/tracks, /playlists/{id}/items or /tracks). */
export function toLibraryTrack(raw: Record<string, unknown>): SpotifyLibraryTrack {
  const album = (raw.album ?? {}) as Record<string, unknown>;
  const artists = Array.isArray(raw.artists) ? (raw.artists as Record<string, unknown>[]) : [];
  const precision = str(album.release_date_precision);
  const id = str(raw.id);
  const ext = (raw.external_ids ?? {}) as Record<string, unknown>;
  return {
    id,
    uri: str(raw.uri) || (id ? `spotify:track:${id}` : ""),
    name: str(raw.name),
    artists: artists.filter(Boolean).map((a) => ({ id: str(a.id), name: str(a.name) })),
    albumId: str(album.id),
    albumName: str(album.name),
    albumImageUrl: thumb(images(album.images)),
    releaseDate: str(album.release_date),
    releaseDatePrecision: precision === "day" || precision === "month" || precision === "year" ? precision : "",
    durationMs: typeof raw.duration_ms === "number" ? raw.duration_ms : 0,
    explicit: raw.explicit === true,
    isrc: str(ext.isrc) || null,
    isLocal: raw.is_local === true,
    isPlayable: typeof raw.is_playable === "boolean" ? raw.is_playable : null,
    url: str((raw.external_urls as Record<string, unknown> | undefined)?.spotify) || (id ? `https://open.spotify.com/track/${id}` : ""),
  };
}

/** Flattens a playlist object. Its count is `items.total` since February 2026 (`tracks.total` before). */
export function toPlaylistSummary(raw: Record<string, unknown>): SpotifyPlaylistSummary {
  const owner = (raw.owner ?? {}) as Record<string, unknown>;
  const count = ((raw.items ?? raw.tracks) ?? {}) as Record<string, unknown>;
  const id = str(raw.id);
  return {
    id,
    uri: str(raw.uri) || `spotify:playlist:${id}`,
    name: str(raw.name),
    description: str(raw.description),
    ownerId: str(owner.id),
    ownerName: str(owner.display_name) || str(owner.id),
    public: typeof raw.public === "boolean" ? raw.public : null,
    collaborative: raw.collaborative === true,
    snapshotId: str(raw.snapshot_id),
    trackCount: typeof count.total === "number" ? count.total : 0,
    imageUrl: thumb(images(raw.images)),
    url: str((raw.external_urls as Record<string, unknown> | undefined)?.spotify) || `https://open.spotify.com/playlist/${id}`,
  };
}

function toPlaylistItem(raw: Record<string, unknown>): SpotifyPlaylistItem {
  const inner = (raw.item ?? raw.track ?? null) as Record<string, unknown> | null;
  const type = inner?.type === "episode" ? "episode" : inner ? "track" : "";
  const track = type === "track" && inner ? toLibraryTrack(inner) : null;
  const addedBy = (raw.added_by ?? null) as Record<string, unknown> | null;
  return {
    addedAt: str(raw.added_at) || null,
    addedBy: str(addedBy?.id) || null,
    isLocal: raw.is_local === true || track?.isLocal === true,
    type,
    track,
    uri: str(inner?.uri),
  };
}

// ---------- the client ----------

export interface SpotifyUserClientOptions {
  /** The app's client id. No secret: PKCE. */
  clientId: string;
  tokenStore: SpotifyUserTokenStore;
  /** Defaults to the global fetch. */
  fetch?: FetchLike;
  /** Per request. Default 15 000. */
  timeoutMs?: number;
  /** Refresh this long before the access token expires. Default 60 000. */
  refreshMarginMs?: number;
  /** 429s one call may wait out. Default 5. */
  maxRateLimitRetries?: number;
  /**
   * The longest Retry-After waited out, seconds. Spotify asking for longer (it can be hours, after too many calls)
   * fails the call at once with SpotifyRateLimitError, and every call until then fails the same way without a
   * request. Default 60.
   */
  maxRetryAfterSeconds?: number;
  /** A wait Spotify asked for earlier (epoch ms), say kept by the app across a restart: calls before it fail without a request. */
  rateLimitedUntil?: number | null;
  /** Told each time Spotify asks for a wait longer than maxRetryAfterSeconds (until, epoch ms), so the app can keep it. */
  onRateLimited?: (until: number) => void;
  /** A 5xx or network failure is tried this many times in all. Default 3. */
  attempts?: number;
  /** Pause between pages of a long list. Default 50. */
  pageDelayMs?: number;
}

export type ProgressFn = (loaded: number, total: number) => void;

export interface SpotifyUserClient {
  /** The saved token, refreshed when it is about to expire. Throws SpotifySignInError when there is none. */
  getToken(): Promise<SpotifyUserToken>;
  /** Whether a token is saved (not whether Spotify still takes it). */
  isSignedIn(): Promise<boolean>;
  /** Forgets the tokens (memory and store). */
  signOut(): Promise<void>;
  /** Any Web API call with the user's token: 401 refreshes once, 429 waits out Retry-After, a 5xx is retried. */
  request<T = unknown>(method: string, path: string, options?: { query?: Record<string, QueryValue>; body?: unknown }): Promise<T>;
  get<T = unknown>(path: string, query?: Record<string, QueryValue>): Promise<T>;
  me(): Promise<SpotifyUserProfile>;
  /**
   * The latest plays, newest first: at most 50, which is all Spotify keeps here (needs user-read-recently-played).
   * `after` (epoch ms) gives only plays after it. `cursor` is the newest play's time, for the next `after`.
   */
  recentlyPlayed(options?: { after?: number; limit?: number }): Promise<{ plays: SpotifyPlay[]; cursor: number | null }>;
  /** Every liked song, newest first, 50 a page. */
  savedTracks(onProgress?: ProgressFn): Promise<SpotifySavedTrack[]>;
  /**
   * The liked songs newer than the first one `known` says the app has, newest first: Spotify lists them by when they
   * were liked, so the read stops on the page where it meets one (a request or two for a library read before). That
   * song and every older one are left out. `total` is Spotify's count of all liked songs, which tells the app whether
   * any were unliked meanwhile; `reachedKnown` is false when no song was known and the whole list was read.
   */
  newSavedTracks(
    known: (song: SpotifySavedTrack) => boolean,
    onProgress?: ProgressFn,
  ): Promise<{ songs: SpotifySavedTrack[]; total: number; reachedKnown: boolean }>;
  /** The user's playlists (their own, followed and collaborative), 50 a page. */
  playlists(onProgress?: ProgressFn): Promise<SpotifyPlaylistSummary[]>;
  /** One playlist's details, without its items. Null when Spotify doesn't know it. */
  getPlaylist(id: string): Promise<SpotifyPlaylistSummary | null>;
  /** Every entry of a playlist, in order, 100 a page. */
  playlistItems(id: string, onProgress?: ProgressFn): Promise<SpotifyPlaylistItem[]>;
  /** Makes a playlist for the user (POST /me/playlists). Private unless `public: true`. */
  createPlaylist(input: { name: string; description?: string; public?: boolean; collaborative?: boolean }): Promise<SpotifyPlaylistSummary>;
  /** Renames, re-describes or changes a playlist's visibility. */
  updatePlaylist(id: string, input: { name?: string; description?: string; public?: boolean; collaborative?: boolean }): Promise<void>;
  /** Appends URIs (or inserts them at `position`), 100 a request. Resolves with the last snapshot id. */
  addItems(id: string, uris: readonly string[], options?: { position?: number }): Promise<string | null>;
  /** Removes every occurrence of each URI, 100 a request. Resolves with the last snapshot id. */
  removeItems(id: string, uris: readonly string[], options?: { snapshotId?: string }): Promise<string | null>;
  /** Artists by id (genres, images, name), 50 a request; unknown ids are dropped. */
  getArtists(ids: readonly string[]): Promise<SpotifyArtistObject[]>;
  /** Tracks by id, 50 a request; unknown ids are dropped. */
  getTracks(ids: readonly string[]): Promise<SpotifyLibraryTrack[]>;
  /**
   * Saves Spotify URIs to the user's library (PUT /me/library, 40 a request): a track is liked, an album, show,
   * episode or audiobook saved, an artist or user followed. Needs user-library-modify (artists and users need
   * user-follow-modify, playlists playlist-modify-public).
   */
  saveToLibrary(uris: readonly string[]): Promise<void>;
  /** Takes URIs out of the library (DELETE /me/library, 40 a request): a track is unliked. Scopes as saveToLibrary. */
  removeFromLibrary(uris: readonly string[]): Promise<void>;
  /** Whether each URI is in the library, in the order asked (GET /me/library/contains, 40 a request). Needs user-library-read for tracks. */
  libraryContains(uris: readonly string[]): Promise<boolean[]>;
  /** When Spotify takes calls again (epoch ms) after asking for a wait too long to sit out; null when it isn't waiting. */
  rateLimitedUntil(): number | null;
}

export function createSpotifyUserClient(options: SpotifyUserClientOptions): SpotifyUserClient {
  const clientId = (options.clientId ?? "").trim();
  const store = options.tokenStore;
  const fetchImpl = options.fetch ?? defaultFetch();
  const timeoutMs = options.timeoutMs ?? 15_000;
  const marginMs = options.refreshMarginMs ?? 60_000;
  const maxRateLimitRetries = options.maxRateLimitRetries ?? 5;
  const maxRetryAfterSeconds = options.maxRetryAfterSeconds ?? 60;
  const attempts = Math.max(1, options.attempts ?? 3);
  const pageDelayMs = options.pageDelayMs ?? 50;
  let blockedUntil = options.rateLimitedUntil ?? 0;

  let token: SpotifyUserToken | null = null;
  let loaded = false;
  let refreshing: Promise<SpotifyUserToken> | null = null;

  const fresh = (t: SpotifyUserToken | null): t is SpotifyUserToken => !!t && Date.now() < t.expiresAt - marginMs;

  async function saved(): Promise<SpotifyUserToken | null> {
    if (loaded && token) return token;
    let t: SpotifyUserToken | null | undefined;
    try {
      t = await store.load();
    } catch {
      t = null;
    }
    loaded = true;
    token = t && typeof t.accessToken === "string" && typeof t.refreshToken === "string" && t.refreshToken ? t : null;
    return token;
  }

  async function put(t: SpotifyUserToken | null): Promise<void> {
    token = t;
    loaded = true;
    try {
      await store.save(t);
    } catch {
      /* a broken store only costs the next restart its sign-in */
    }
  }

  function refresh(from: SpotifyUserToken): Promise<SpotifyUserToken> {
    if (!clientId) return Promise.reject(new SpotifyApiError(0, "A Spotify client id is required."));
    refreshing ??= refreshUserToken({ clientId, refreshToken: from.refreshToken, fetch: fetchImpl, timeoutMs })
      .then(async (t) => {
        await put(t);
        return t;
      })
      .catch(async (err) => {
        if (isSpotifySignInError(err)) await put(null);
        throw err;
      })
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  async function getToken(): Promise<SpotifyUserToken> {
    if (refreshing) return refreshing;
    const t = await saved();
    if (!t) throw new SpotifySignInError("Not signed in to Spotify.");
    return fresh(t) ? t : refresh(t);
  }

  async function request<T>(method: string, path: string, o: { query?: Record<string, QueryValue>; body?: unknown } = {}): Promise<T> {
    const url = buildUrl(path, o.query);
    let refreshed = false;
    let rateLimited = 0;
    let failures = 0;
    for (;;) {
      if (Date.now() < blockedUntil) throw new SpotifyRateLimitError(blockedUntil);
      const t = await getToken();
      const init: FetchLikeInit = { method, headers: { Authorization: `Bearer ${t.accessToken}` } };
      if (o.body !== undefined) {
        init.headers!["Content-Type"] = "application/json";
        init.body = JSON.stringify(o.body);
      }
      let r;
      try {
        r = await send(fetchImpl, url, init, timeoutMs);
      } catch (err) {
        // Timeouts and network errors: a read is safe to repeat; a write might have landed, so it isn't.
        if (method === "GET" && ++failures < attempts) {
          await sleep(500 * 2 ** (failures - 1));
          continue;
        }
        throw err;
      }
      if (r.res.ok) return (r.json ?? null) as T;
      if (r.res.status === 401 && !refreshed) {
        refreshed = true;
        await refresh(t);
        continue;
      }
      if (r.res.status === 429) {
        const wait = retryAfterSeconds(r.res, 2);
        if (wait <= maxRetryAfterSeconds && rateLimited < maxRateLimitRetries) {
          rateLimited++;
          await sleep(wait * 1000);
          continue;
        }
        // Calling again before then only keeps the app limited, so nothing is sent until it's over.
        blockedUntil = Date.now() + wait * 1000;
        options.onRateLimited?.(blockedUntil);
        throw new SpotifyRateLimitError(blockedUntil, r.json ?? r.text);
      }
      if (r.res.status >= 500 && ++failures < attempts) {
        await sleep(500 * 2 ** (failures - 1));
        continue;
      }
      throw errorFrom("Spotify API error", r);
    }
  }

  const get = <T>(path: string, query?: Record<string, QueryValue>) => request<T>("GET", path, { query });

  /** Follows `next` from the first page, collecting `pick(item)` for each item, up to the first one `stop` is true for. */
  async function pages<R>(
    first: string,
    query: Record<string, QueryValue>,
    pick: (item: Record<string, unknown>) => R | null,
    onProgress?: ProgressFn,
    stop?: (v: R) => boolean,
  ): Promise<{ items: R[]; total: number; stopped: boolean }> {
    const out: R[] = [];
    let page = await get<{ items?: (Record<string, unknown> | null)[]; next?: string | null; total?: number }>(first, query);
    let seen = 0;
    for (;;) {
      const items = page?.items ?? [];
      seen += items.length;
      const total = typeof page?.total === "number" ? page.total : seen;
      for (const item of items) {
        if (!item) continue;
        const v = pick(item);
        if (v === null) continue;
        if (stop?.(v)) {
          onProgress?.(Math.min(seen, total), total);
          return { items: out, total, stopped: true };
        }
        out.push(v);
      }
      onProgress?.(Math.min(seen, total), total);
      if (!page?.next || items.length === 0) return { items: out, total, stopped: false };
      if (pageDelayMs > 0) await sleep(pageDelayMs);
      page = await get(page.next);
    }
  }

  async function batched<R>(ids: readonly string[], size: number, fn: (batch: string[]) => Promise<R[]>): Promise<R[]> {
    const clean = [...new Set(ids.filter((id) => /^[A-Za-z0-9]+$/.test(id)))];
    const out: R[] = [];
    for (let i = 0; i < clean.length; i += size) {
      if (i > 0 && pageDelayMs > 0) await sleep(pageDelayMs);
      out.push(...(await fn(clean.slice(i, i + size))));
    }
    return out;
  }

  const playlistPath = (id: string) => `/playlists/${encodeURIComponent(id)}`;
  const toSaved = (item: Record<string, unknown>): SpotifySavedTrack | null =>
    item.track ? { addedAt: str(item.added_at), track: toLibraryTrack(item.track as Record<string, unknown>) } : null;

  /** The library endpoints take URIs, 40 a request, comma-separated in the query. */
  async function libraryCall(method: "PUT" | "DELETE", uris: readonly string[]): Promise<void> {
    const unique = [...new Set(uris.filter((u) => LIBRARY_URI.test(u)))];
    for (let i = 0; i < unique.length; i += 40) {
      if (i > 0 && pageDelayMs > 0) await sleep(pageDelayMs);
      await request(method, "/me/library", { query: { uris: unique.slice(i, i + 40).join(",") } });
    }
  }

  return {
    getToken,
    isSignedIn: async () => (await saved()) !== null,
    signOut: () => put(null),
    request,
    get,

    async me() {
      const raw = (await get<Record<string, unknown>>("/me")) ?? {};
      const id = str(raw.id);
      return {
        id,
        accountId: str(raw.account_id) || null,
        name: str(raw.display_name) || id,
        uri: str(raw.uri),
        url: str((raw.external_urls as Record<string, unknown> | undefined)?.spotify),
        imageUrl: thumb(images(raw.images)),
      };
    },

    async recentlyPlayed(o = {}) {
      const r = await get<{ items?: (Record<string, unknown> | null)[]; cursors?: { after?: string | null } | null }>("/me/player/recently-played", {
        limit: Math.min(50, Math.max(1, Math.floor(o.limit ?? 50))),
        after: o.after != null ? Math.floor(o.after) : undefined,
      });
      const plays = (r?.items ?? [])
        .filter((i): i is Record<string, unknown> => !!i && !!i.track)
        .map((i) => ({
          playedAt: str(i.played_at),
          track: toLibraryTrack(i.track as Record<string, unknown>),
          context: str((i.context as Record<string, unknown> | null)?.uri) || null,
        }));
      const after = Number(r?.cursors?.after);
      const newest = plays.reduce((m, p) => Math.max(m, Date.parse(p.playedAt) || 0), 0);
      return { plays, cursor: Number.isFinite(after) && after > 0 ? after : newest || null };
    },

    savedTracks: async (onProgress) => (await pages("/me/tracks", { limit: 50 }, toSaved, onProgress)).items,

    async newSavedTracks(known, onProgress) {
      const r = await pages("/me/tracks", { limit: 50 }, toSaved, onProgress, known);
      return { songs: r.items, total: r.total, reachedKnown: r.stopped };
    },

    playlists: async (onProgress) => (await pages("/me/playlists", { limit: 50 }, (item) => toPlaylistSummary(item), onProgress)).items,

    async getPlaylist(id) {
      try {
        const raw = await get<Record<string, unknown> | null>(playlistPath(id), {
          fields: "id,name,description,uri,public,collaborative,snapshot_id,images,external_urls,owner(id,display_name),items(total),tracks(total)",
        });
        return raw && typeof raw.id === "string" ? toPlaylistSummary(raw) : null;
      } catch (err) {
        if (err instanceof SpotifyApiError && (err.status === 404 || err.status === 400)) return null;
        throw err;
      }
    },

    playlistItems: async (id, onProgress) => (await pages(`${playlistPath(id)}/items`, { limit: 100 }, (item) => toPlaylistItem(item), onProgress)).items,

    async createPlaylist(input) {
      const raw = await request<Record<string, unknown>>("POST", "/me/playlists", {
        body: { name: input.name, description: input.description ?? "", public: input.public ?? false, collaborative: input.collaborative ?? false },
      });
      return toPlaylistSummary(raw ?? {});
    },

    async updatePlaylist(id, input) {
      const body: Record<string, unknown> = {};
      for (const k of ["name", "description", "public", "collaborative"] as const) if (input[k] !== undefined) body[k] = input[k];
      if (Object.keys(body).length) await request("PUT", playlistPath(id), { body });
    },

    async addItems(id, uris, o = {}) {
      let snapshot: string | null = null;
      for (let i = 0; i < uris.length; i += 100) {
        const body: Record<string, unknown> = { uris: uris.slice(i, i + 100) };
        if (o.position !== undefined) body.position = o.position + i;
        const r = await request<{ snapshot_id?: string } | null>("POST", `${playlistPath(id)}/items`, { body });
        snapshot = r?.snapshot_id ?? snapshot;
      }
      return snapshot;
    },

    async removeItems(id, uris, o = {}) {
      let snapshot: string | null = null;
      const unique = [...new Set(uris)];
      for (let i = 0; i < unique.length; i += 100) {
        const body: Record<string, unknown> = { items: unique.slice(i, i + 100).map((uri) => ({ uri })) };
        // A snapshot id only holds for the first request: each removal makes a new one.
        if (i === 0 && o.snapshotId) body.snapshot_id = o.snapshotId;
        const r = await request<{ snapshot_id?: string } | null>("DELETE", `${playlistPath(id)}/items`, { body });
        snapshot = r?.snapshot_id ?? snapshot;
      }
      return snapshot;
    },

    getArtists: (ids) =>
      batched(ids, 50, async (batch) => {
        const r = await get<{ artists?: (SpotifyArtistObject | null)[] }>("/artists", { ids: batch.join(",") });
        return (r?.artists ?? []).filter((a): a is SpotifyArtistObject => !!a);
      }),

    getTracks: (ids) =>
      batched(ids, 50, async (batch) => {
        const r = await get<{ tracks?: (Record<string, unknown> | null)[] }>("/tracks", { ids: batch.join(",") });
        return (r?.tracks ?? []).filter((t): t is Record<string, unknown> => !!t).map(toLibraryTrack);
      }),

    saveToLibrary: (uris) => libraryCall("PUT", uris),

    removeFromLibrary: (uris) => libraryCall("DELETE", uris),

    async libraryContains(uris) {
      const out: boolean[] = [];
      for (let i = 0; i < uris.length; i += 40) {
        if (i > 0 && pageDelayMs > 0) await sleep(pageDelayMs);
        const batch = uris.slice(i, i + 40);
        // A malformed URI would fail the whole request: it's simply not in the library.
        const asked = batch.filter((u) => LIBRARY_URI.test(u));
        const r = asked.length ? await get<unknown>("/me/library/contains", { uris: asked.join(",") }) : [];
        const answers = new Map(asked.map((u, k) => [u, Array.isArray(r) && r[k] === true]));
        for (const u of batch) out.push(answers.get(u) ?? false);
      }
      return out;
    },

    rateLimitedUntil: () => (Date.now() < blockedUntil ? blockedUntil : null),
  };
}
