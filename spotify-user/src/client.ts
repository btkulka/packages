// The signed-in client: a token from the app's store, refreshed before it runs out (one refresh at a time),
// a 401 cured by one refresh, 429s waited out (Retry-After) and 5xx backed off by http-kit, then the calls.

import { defaultFetch, request, sleep, type FetchLike } from "@btkulka/http-kit";
import { SpotifyAuthError, SpotifyUserError, spotifyError, wrap } from "./errors.js";
import { toPlaylistEntry, toUserArtist, toUserPlaylist, toUserProfile, toUserTrack } from "./flatten.js";
import { refreshToken as refreshWith, type SpotifyUserToken } from "./pkce.js";
import type {
  PlayedTrack,
  PlaylistEntry,
  RawArtist,
  RawPage,
  RawPlaylist,
  RawPlaylistItem,
  RawTrack,
  RawUser,
  SavedTrack,
  TimeRange,
  UserArtist,
  UserPlaylist,
  UserProfile,
  UserTrack,
} from "./types.js";

export const SPOTIFY_API_URL = "https://api.spotify.com/v1";
/** Playlist adds, removes and replaces take at most this many URIs a call. */
export const PLAYLIST_BATCH = 100;
/** /me/library saves, removals and checks take at most this many URIs a call. */
export const LIBRARY_BATCH = 40;
/** GET /artists takes at most this many IDs a call. */
export const ARTISTS_BATCH = 50;
/** The Personal tier's search page: at most 10 results, and offset + limit never past 1000. */
export const SEARCH_PAGE = 10;
export const SEARCH_MAX_OFFSET = 1000;

/**
 * Where the token lives between runs (an app's settings table, encrypted). Both may be async. `save(null)`
 * means signed out: the refresh token was refused, or the app called signOut().
 */
export interface SpotifyUserTokenStore {
  load(): SpotifyUserToken | null | undefined | Promise<SpotifyUserToken | null | undefined>;
  save(token: SpotifyUserToken | null): void | Promise<void>;
}

/** A store in memory only, for tests and scripts. */
export function memoryTokenStore(initial: SpotifyUserToken | null = null): SpotifyUserTokenStore & { current(): SpotifyUserToken | null } {
  let t = initial;
  return {
    load: () => t,
    save: (next) => {
      t = next;
    },
    current: () => t,
  };
}

export interface SpotifyUserClientOptions {
  clientId: string;
  tokenStore: SpotifyUserTokenStore;
  fetch?: FetchLike;
  /** Per attempt. Default 20 000. */
  timeoutMs?: number;
  /** Refresh this long before the access token runs out. Default 120 000. */
  refreshMarginMs?: number;
  /** Attempts per call, the first included (429s and 5xx). Default 4. */
  attempts?: number;
  /** Ceiling on one Retry-After wait. Default 60 000. */
  maxRetryAfterMs?: number;
  /** A pause between pages of a long list, to stay clear of the rate limit. Default 50. */
  pageDelayMs?: number;
  /** A market for is_playable and relinking ("from_token" is the signed-in account's). Default "from_token". */
  market?: string;
  now?: () => number;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface ListOptions extends CallOptions {
  /** After each page: how many so far, and of how many. */
  onProgress?: (loaded: number, total: number) => void;
}

export interface SpotifyRequest {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  signal?: AbortSignal;
}

export interface PlaylistDetails {
  name?: string;
  description?: string;
  public?: boolean;
  collaborative?: boolean;
}

export interface SpotifyUserClient {
  readonly clientId: string;
  /** The token, refreshed when it's about to run out. Throws SpotifyAuthError when there is none or Spotify refused the refresh. */
  getToken(): Promise<SpotifyUserToken>;
  getAccessToken(): Promise<string>;
  /** Whether a token is stored (not whether Spotify still takes it: `me()` asks). */
  isSignedIn(): Promise<boolean>;
  /** Saves a token from a sign-in (exchangeCode or the loopback). */
  setToken(token: SpotifyUserToken): Promise<void>;
  /** Forgets the token here and in the store. Spotify keeps the grant until the person removes the app at spotify.com/account/apps. */
  signOut(): Promise<void>;
  /** Any Web API call: `path` is under /v1 or a full api.spotify.com URL. Returns the parsed JSON (undefined for an empty body). */
  request<T = unknown>(path: string, req?: SpotifyRequest): Promise<T>;

  me(o?: CallOptions): Promise<UserProfile>;
  /** Every playlist the person has (theirs, followed and collaborative), 50 a page. */
  playlists(o?: ListOptions): Promise<UserPlaylist[]>;
  playlist(id: string, o?: CallOptions): Promise<UserPlaylist>;
  /**
   * Every row of a playlist in order, 100 a page, unavailable and local ones included so positions are true.
   * Spotify's own editorial playlists answer 404; other people's are readable when they're visible.
   */
  playlistItems(id: string, o?: ListOptions): Promise<PlaylistEntry[]>;
  /** Liked songs, newest first; `max` stops early. */
  savedTracks(o?: ListOptions & { max?: number }): Promise<SavedTrack[]>;
  /** Top tracks for a time range, up to `limit` (Spotify gives at most ~100). */
  topTracks(range?: TimeRange, o?: CallOptions & { limit?: number }): Promise<UserTrack[]>;
  topArtists(range?: TimeRange, o?: CallOptions & { limit?: number }): Promise<UserArtist[]>;
  /** The last plays, newest first; Spotify keeps 50. */
  recentlyPlayed(o?: CallOptions & { limit?: number }): Promise<PlayedTrack[]>;
  /** Artists by ID in batches of 50, in the order asked; unknown IDs are left out. */
  artists(ids: string[], o?: CallOptions): Promise<UserArtist[]>;
  /**
   * Track search, paged by 10 up to `limit` (and never past Spotify's offset 1000). The query takes Spotify's
   * filters: `artist:"…"`, `genre:"…"`, `year:2019-2024`, `track:"…"`.
   */
  searchTracks(q: string, o?: CallOptions & { limit?: number; offset?: number }): Promise<UserTrack[]>;
  searchArtists(q: string, o?: CallOptions & { limit?: number }): Promise<UserArtist[]>;

  createPlaylist(details: PlaylistDetails & { name: string }, o?: CallOptions): Promise<UserPlaylist>;
  updatePlaylist(id: string, details: PlaylistDetails, o?: CallOptions): Promise<void>;
  /** Adds in batches of 100 (appended, or from `position` on). Returns the last snapshot id. */
  addItems(id: string, uris: string[], o?: CallOptions & { position?: number }): Promise<string>;
  /** Removes every occurrence of each URI, 100 a call. `snapshotId` makes Spotify check against that version. */
  removeItems(id: string, uris: string[], o?: CallOptions & { snapshotId?: string }): Promise<string>;
  /** Moves `rangeLength` rows from `rangeStart` to before `insertBefore` (positions before the move). */
  reorderItems(id: string, move: { rangeStart: number; insertBefore: number; rangeLength?: number; snapshotId?: string }, o?: CallOptions): Promise<string>;
  /** Makes the playlist exactly these URIs, in order: the first 100 replace, the rest are added. Every row's added date becomes now. */
  replaceItems(id: string, uris: string[], o?: CallOptions): Promise<string>;
  /** Unfollows a playlist: for one of the person's own, that's deleting it (Spotify keeps it restorable a while). */
  unfollowPlaylist(id: string, o?: CallOptions): Promise<void>;
  /** /me/library, 40 URIs a call: tracks, albums, artists, playlists, shows. */
  saveToLibrary(uris: string[], o?: CallOptions): Promise<void>;
  removeFromLibrary(uris: string[], o?: CallOptions): Promise<void>;
  libraryContains(uris: string[], o?: CallOptions): Promise<boolean[]>;
}

export function createSpotifyUserClient(options: SpotifyUserClientOptions): SpotifyUserClient {
  const clientId = (options.clientId ?? "").trim();
  const store = options.tokenStore;
  const fetchImpl = options.fetch ?? defaultFetch();
  const timeoutMs = options.timeoutMs ?? 20_000;
  const marginMs = options.refreshMarginMs ?? 120_000;
  const attempts = options.attempts ?? 4;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 60_000;
  const pageDelayMs = options.pageDelayMs ?? 50;
  const market = options.market ?? "from_token";
  const now = options.now ?? Date.now;

  let token: SpotifyUserToken | null | undefined; // undefined: not loaded yet
  let refreshing: Promise<SpotifyUserToken> | null = null;

  async function current(): Promise<SpotifyUserToken | null> {
    if (token === undefined) {
      try {
        const t = await store.load();
        token = t && typeof t.accessToken === "string" && typeof t.refreshToken === "string" && t.refreshToken ? t : null;
      } catch {
        token = null;
      }
    }
    return token;
  }

  async function save(t: SpotifyUserToken | null): Promise<void> {
    token = t;
    try {
      await store.save(t);
    } catch {
      /* the store failing costs the next run a sign-in, not this call */
    }
  }

  async function refresh(stale: SpotifyUserToken): Promise<SpotifyUserToken> {
    refreshing ??= (async () => {
      if (!clientId) throw new SpotifyAuthError("A Spotify client ID is needed to refresh the sign-in.");
      try {
        const next = await refreshWith({ clientId, token: stale, fetch: fetchImpl, timeoutMs, now });
        await save(next);
        return next;
      } catch (err) {
        if (err instanceof SpotifyAuthError) await save(null);
        throw err;
      }
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function getToken(): Promise<SpotifyUserToken> {
    if (refreshing) return refreshing;
    const t = await current();
    if (!t) throw new SpotifyAuthError("Not signed in to Spotify.");
    if (now() < t.expiresAt - marginMs) return t;
    return refresh(t);
  }

  function url(path: string, query?: SpotifyRequest["query"]): string {
    let base: string;
    if (/^https?:\/\//i.test(path)) {
      if (!path.startsWith(`${SPOTIFY_API_URL}/`)) throw new SpotifyUserError(`Only ${SPOTIFY_API_URL} is called with the Spotify token, not ${path}.`);
      base = path;
    } else base = `${SPOTIFY_API_URL}${path.startsWith("/") ? "" : "/"}${path}`;
    if (!query) return base;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== "") params.append(k, String(v));
    const qs = params.toString();
    return qs ? `${base}${base.includes("?") ? "&" : "?"}${qs}` : base;
  }

  async function call<T>(path: string, req: SpotifyRequest = {}): Promise<T> {
    const target = url(path, req.query);
    const method = req.method ?? "GET";
    let retried401 = false;
    for (;;) {
      const t = await getToken();
      const headers: Record<string, string> = { Authorization: `Bearer ${t.accessToken}` };
      let body: string | undefined;
      if (req.body !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(req.body);
      }
      try {
        const r = await request(
          fetchImpl,
          target,
          { method, headers, body, signal: req.signal },
          { timeoutMs, attempts, maxRetryAfterMs, label: "Spotify", signal: req.signal, error: (res, u) => spotifyError(res, u) },
        );
        return r.json as T;
      } catch (err) {
        if (err instanceof SpotifyUserError && err.status === 401 && !retried401) {
          retried401 = true;
          // Another call may have refreshed while this one was out; only refresh if the token is still the one refused.
          if (!(token && token.accessToken !== t.accessToken)) await refresh(t);
          continue;
        }
        if (err instanceof SpotifyUserError && err.status === 401) {
          throw new SpotifyAuthError(`${err.message}. Sign in to Spotify again.`, { status: 401, spotifyMessage: err.spotifyMessage, body: err.body, url: err.url });
        }
        throw wrap(err);
      }
    }
  }

  /** Follows `next` until it runs out (or `max`), pausing between pages. */
  async function pages<R, T>(first: string, query: SpotifyRequest["query"], map: (raw: R, index: number) => T | null, o: ListOptions & { max?: number } = {}): Promise<T[]> {
    const out: T[] = [];
    let next: string | null = url(first, query);
    let index = 0;
    while (next) {
      const page: RawPage<R> = await call<RawPage<R>>(next, { signal: o.signal });
      const items = page?.items ?? [];
      for (const raw of items) {
        const v = raw == null ? null : map(raw, index);
        index++;
        if (v != null) out.push(v);
        if (o.max != null && out.length >= o.max) break;
      }
      o.onProgress?.(index, page?.total ?? index);
      if (o.max != null && out.length >= o.max) break;
      next = items.length ? (page?.next ?? null) : null;
      if (next && pageDelayMs > 0) await sleep(pageDelayMs, o.signal);
    }
    return out;
  }

  function chunks<T>(list: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }

  const id = (s: string) => encodeURIComponent(s);

  return {
    clientId,
    getToken,
    getAccessToken: async () => (await getToken()).accessToken,
    isSignedIn: async () => !!(await current()),
    setToken: (t) => save(t),
    signOut: () => save(null),
    request: call,

    me: async (o = {}) => toUserProfile(await call<RawUser>("/me", { signal: o.signal })),

    playlists: (o = {}) => pages<RawPlaylist, UserPlaylist>("/me/playlists", { limit: 50 }, (p) => (p.id ? toUserPlaylist(p) : null), o),

    playlist: async (pid, o = {}) => toUserPlaylist(await call<RawPlaylist>(`/playlists/${id(pid)}`, { signal: o.signal, query: { market } })),

    playlistItems: (pid, o = {}) =>
      pages<RawPlaylistItem, PlaylistEntry>(`/playlists/${id(pid)}/items`, { limit: 100, market, additional_types: "track,episode" }, (raw, i) => toPlaylistEntry(raw, i), o),

    savedTracks: (o = {}) =>
      pages<{ added_at?: string; track?: RawTrack | null }, SavedTrack>(
        "/me/tracks",
        { limit: 50, market },
        (raw) => (raw.track && raw.track.uri ? { addedAt: raw.added_at ?? "", track: toUserTrack(raw.track) } : null),
        o,
      ),

    topTracks: async (range = "medium_term", o = {}) => {
      const limit = Math.min(Math.max(1, o.limit ?? 50), 100);
      const out: UserTrack[] = [];
      for (let offset = 0; offset < limit; offset += 50) {
        const page = await call<RawPage<RawTrack>>("/me/top/tracks", { signal: o.signal, query: { time_range: range, limit: Math.min(50, limit - offset), offset } });
        const items = (page?.items ?? []).filter((t): t is RawTrack => !!t?.uri);
        out.push(...items.map(toUserTrack));
        if (items.length < Math.min(50, limit - offset) || !page?.next) break;
      }
      return out;
    },

    topArtists: async (range = "medium_term", o = {}) => {
      const limit = Math.min(Math.max(1, o.limit ?? 50), 100);
      const out: UserArtist[] = [];
      for (let offset = 0; offset < limit; offset += 50) {
        const page = await call<RawPage<RawArtist>>("/me/top/artists", { signal: o.signal, query: { time_range: range, limit: Math.min(50, limit - offset), offset } });
        const items = (page?.items ?? []).filter((a): a is RawArtist => !!a?.id);
        out.push(...items.map(toUserArtist));
        if (items.length < Math.min(50, limit - offset) || !page?.next) break;
      }
      return out;
    },

    recentlyPlayed: async (o = {}) => {
      const page = await call<{ items?: ({ played_at?: string; track?: RawTrack | null; context?: { uri?: string } | null } | null)[] }>(
        "/me/player/recently-played",
        { signal: o.signal, query: { limit: Math.min(50, Math.max(1, o.limit ?? 50)) } },
      );
      return (page?.items ?? [])
        .filter((p): p is { played_at?: string; track: RawTrack; context?: { uri?: string } | null } => !!p?.track?.uri)
        .map((p) => ({ playedAt: p.played_at ?? "", track: toUserTrack(p.track), contextUri: p.context?.uri ?? null }));
    },

    artists: async (ids, o = {}) => {
      const unique = [...new Set(ids.filter((x) => /^[A-Za-z0-9]+$/.test(x)))];
      const out: UserArtist[] = [];
      for (const batch of chunks(unique, ARTISTS_BATCH)) {
        const r = await call<{ artists?: (RawArtist | null)[] }>("/artists", { signal: o.signal, query: { ids: batch.join(",") } });
        for (const a of r?.artists ?? []) if (a?.id) out.push(toUserArtist(a));
      }
      return out;
    },

    searchTracks: async (q, o = {}) => {
      const query = q.trim().slice(0, 250);
      if (!query) return [];
      const want = Math.max(1, o.limit ?? SEARCH_PAGE);
      const out: UserTrack[] = [];
      for (let offset = Math.max(0, o.offset ?? 0); out.length < want && offset + 1 <= SEARCH_MAX_OFFSET; ) {
        const limit = Math.min(SEARCH_PAGE, want - out.length, SEARCH_MAX_OFFSET - offset);
        const r = await call<{ tracks?: RawPage<RawTrack> }>("/search", { signal: o.signal, query: { q: query, type: "track", limit, offset, market } });
        const items = (r?.tracks?.items ?? []).filter((t): t is RawTrack => !!t?.uri);
        out.push(...items.map(toUserTrack));
        offset += limit;
        if (items.length < limit || !r?.tracks?.next) break;
        if (pageDelayMs > 0) await sleep(pageDelayMs, o.signal);
      }
      return out;
    },

    searchArtists: async (q, o = {}) => {
      const query = q.trim().slice(0, 250);
      if (!query) return [];
      const r = await call<{ artists?: RawPage<RawArtist> }>("/search", { signal: o.signal, query: { q: query, type: "artist", limit: Math.min(SEARCH_PAGE, Math.max(1, o.limit ?? SEARCH_PAGE)) } });
      return (r?.artists?.items ?? []).filter((a): a is RawArtist => !!a?.id).map(toUserArtist);
    },

    createPlaylist: async (details, o = {}) => {
      const body: Record<string, unknown> = { name: details.name };
      if (details.description !== undefined) body.description = details.description;
      if (details.public !== undefined) body.public = details.public;
      if (details.collaborative !== undefined) body.collaborative = details.collaborative;
      return toUserPlaylist(await call<RawPlaylist>("/me/playlists", { method: "POST", body, signal: o.signal }));
    },

    updatePlaylist: async (pid, details, o = {}) => {
      const body = Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined));
      if (!Object.keys(body).length) return;
      await call(`/playlists/${id(pid)}`, { method: "PUT", body, signal: o.signal });
    },

    addItems: async (pid, uris, o = {}) => {
      let snapshot = "";
      let position = o.position;
      for (const batch of chunks(uris, PLAYLIST_BATCH)) {
        const body: Record<string, unknown> = { uris: batch };
        if (position !== undefined) body.position = position;
        const r = await call<{ snapshot_id?: string }>(`/playlists/${id(pid)}/items`, { method: "POST", body, signal: o.signal });
        snapshot = r?.snapshot_id ?? snapshot;
        if (position !== undefined) position += batch.length;
      }
      return snapshot;
    },

    removeItems: async (pid, uris, o = {}) => {
      let snapshot = o.snapshotId ?? "";
      for (const batch of chunks([...new Set(uris)], PLAYLIST_BATCH)) {
        const body: Record<string, unknown> = { items: batch.map((uri) => ({ uri })) };
        if (snapshot) body.snapshot_id = snapshot;
        const r = await call<{ snapshot_id?: string }>(`/playlists/${id(pid)}/items`, { method: "DELETE", body, signal: o.signal });
        snapshot = r?.snapshot_id ?? snapshot;
      }
      return snapshot;
    },

    reorderItems: async (pid, move, o = {}) => {
      const body: Record<string, unknown> = { range_start: move.rangeStart, insert_before: move.insertBefore, range_length: move.rangeLength ?? 1 };
      if (move.snapshotId) body.snapshot_id = move.snapshotId;
      const r = await call<{ snapshot_id?: string }>(`/playlists/${id(pid)}/items`, { method: "PUT", body, signal: o.signal });
      return r?.snapshot_id ?? "";
    },

    replaceItems: async (pid, uris, o = {}) => {
      const [first = [], ...rest] = chunks(uris, PLAYLIST_BATCH);
      const r = await call<{ snapshot_id?: string }>(`/playlists/${id(pid)}/items`, { method: "PUT", body: { uris: first }, signal: o.signal });
      let snapshot = r?.snapshot_id ?? "";
      for (const batch of rest) {
        const a = await call<{ snapshot_id?: string }>(`/playlists/${id(pid)}/items`, { method: "POST", body: { uris: batch }, signal: o.signal });
        snapshot = a?.snapshot_id ?? snapshot;
      }
      return snapshot;
    },

    unfollowPlaylist: async (pid, o = {}) => {
      await call("/me/library", { method: "DELETE", query: { uris: `spotify:playlist:${pid}` }, signal: o.signal });
    },

    saveToLibrary: async (uris, o = {}) => {
      for (const batch of chunks([...new Set(uris)], LIBRARY_BATCH)) await call("/me/library", { method: "PUT", query: { uris: batch.join(",") }, signal: o.signal });
    },

    removeFromLibrary: async (uris, o = {}) => {
      for (const batch of chunks([...new Set(uris)], LIBRARY_BATCH)) await call("/me/library", { method: "DELETE", query: { uris: batch.join(",") }, signal: o.signal });
    },

    libraryContains: async (uris, o = {}) => {
      const out: boolean[] = [];
      for (const batch of chunks(uris, LIBRARY_BATCH)) {
        const r = await call<unknown>("/me/library/contains", { query: { uris: batch.join(",") }, signal: o.signal });
        const flags = Array.isArray(r) ? r : [];
        for (let i = 0; i < batch.length; i++) out.push(flags[i] === true);
      }
      return out;
    },
  };
}
