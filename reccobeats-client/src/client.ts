// ReccoBeats' public API (https://api.reccobeats.com/v1), looked up by Spotify track ID. No key.
// Both calls take up to 40 IDs a request and answer only for the tracks ReccoBeats knows, each
// entry naming its Spotify track in `href`; answers come back as a Map keyed by Spotify ID, so an
// unknown track is simply absent. Built on @btkulka/http-kit. Browser-safe.

import { HttpError, defaultFetch, request, sleep, withQuery, type FetchLike, type SendResult } from "@btkulka/http-kit";

export const RECCOBEATS_API_URL = "https://api.reccobeats.com/v1";
/** ReccoBeats' ceiling on `ids` for /audio-features and /track ("size must be between 1 and 40"). */
export const RECCOBEATS_MAX_IDS = 40;

export interface ReccoBeatsAudioFeatures {
  spotifyId: string;
  /** ReccoBeats' own id (a UUID). */
  reccobeatsId: string;
  isrc: string | null;
  /** Beats per minute, as analysed: a half- or double-time reading happens. */
  tempo: number | null;
  /** Pitch class 0 (C) to 11 (B); null when unknown. */
  key: number | null;
  /** 1 major, 0 minor; null when unknown. */
  mode: 0 | 1 | null;
  /** The rest are 0–1, as Spotify's audio features were; loudness is dB (about -60 to 0). */
  energy: number | null;
  danceability: number | null;
  valence: number | null;
  acousticness: number | null;
  instrumentalness: number | null;
  liveness: number | null;
  speechiness: number | null;
  loudness: number | null;
}

export interface ReccoBeatsTrack {
  spotifyId: string;
  reccobeatsId: string;
  title: string;
  /** With their Spotify ids where ReccoBeats has them. */
  artists: { reccobeatsId: string; name: string; spotifyId: string | null }[];
  durationMs: number | null;
  isrc: string | null;
  /** Spotify's 0–100 popularity, as ReccoBeats last read it; null when it has none. */
  popularity: number | null;
  /** ISO country codes. */
  availableCountries: string[];
}

export interface ReccoBeatsClientOptions {
  /** Defaults to the global fetch. */
  fetch?: FetchLike;
  /** Default https://api.reccobeats.com/v1. */
  baseUrl?: string;
  /** Per attempt. Default 15 000. */
  timeoutMs?: number;
  /** Attempts in all for a 5xx, a timeout, a dropped connection or a 429. Default 4. */
  attempts?: number;
  /** The first backoff wait, doubled each retry. Default 1 000. */
  baseDelayMs?: number;
  /** Pause between batches, to be a polite guest on a free API. Default 150. */
  batchDelayMs?: number;
}

export interface LookupOptions {
  signal?: AbortSignal;
  /** After each batch: how many IDs were asked about so far, of how many. */
  onProgress?: (done: number, total: number) => void;
}

export interface ReccoBeatsClient {
  /** Audio features for each Spotify track ID ReccoBeats knows. */
  audioFeatures(spotifyIds: readonly string[], options?: LookupOptions): Promise<Map<string, ReccoBeatsAudioFeatures>>;
  /** Track data (popularity, ISRC, duration, artists) for each Spotify track ID ReccoBeats knows. */
  tracks(spotifyIds: readonly string[], options?: LookupOptions): Promise<Map<string, ReccoBeatsTrack>>;
}

/** A failed ReccoBeats call: http-kit's HttpError with ReccoBeats' own messages. */
export class ReccoBeatsError extends HttpError {
  constructor(message: string, init: ConstructorParameters<typeof HttpError>[1] = {}) {
    super(message, init);
    this.name = "ReccoBeatsError";
  }
}

/** The Spotify track ID in `https://open.spotify.com/track/<id>` (or a `spotify:track:` URI); null otherwise. */
export function spotifyIdFromHref(href: unknown): string | null {
  if (typeof href !== "string") return null;
  const m = href.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:track|artist)\/([A-Za-z0-9]+)/i) ?? href.match(/^spotify:(?:track|artist):([A-Za-z0-9]+)$/);
  return m ? m[1]! : null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

function toFeatures(spotifyId: string, raw: Record<string, unknown>): ReccoBeatsAudioFeatures {
  const key = num(raw.key);
  const mode = num(raw.mode);
  return {
    spotifyId,
    reccobeatsId: text(raw.id),
    isrc: text(raw.isrc) || null,
    tempo: num(raw.tempo) && num(raw.tempo)! > 0 ? num(raw.tempo) : null,
    key: key !== null && key >= 0 && key <= 11 ? key : null,
    mode: mode === 0 || mode === 1 ? mode : null,
    energy: num(raw.energy),
    danceability: num(raw.danceability),
    valence: num(raw.valence),
    acousticness: num(raw.acousticness),
    instrumentalness: num(raw.instrumentalness),
    liveness: num(raw.liveness),
    speechiness: num(raw.speechiness),
    loudness: num(raw.loudness),
  };
}

function toTrack(spotifyId: string, raw: Record<string, unknown>): ReccoBeatsTrack {
  const artists = Array.isArray(raw.artists) ? (raw.artists as Record<string, unknown>[]) : [];
  const popularity = num(raw.popularity);
  return {
    spotifyId,
    reccobeatsId: text(raw.id),
    title: text(raw.trackTitle),
    artists: artists.filter(Boolean).map((a) => ({ reccobeatsId: text(a.id), name: text(a.name), spotifyId: spotifyIdFromHref(a.href) })),
    durationMs: num(raw.durationMs),
    isrc: text(raw.isrc) || null,
    popularity: popularity !== null && popularity >= 0 && popularity <= 100 ? popularity : null,
    availableCountries: text(raw.availableCountries).split(",").map((c) => c.trim()).filter(Boolean),
  };
}

/** What ReccoBeats said went wrong: `{ errors: [{ message }] }`, `{ error }` or `{ message }`. */
function said(r: SendResult): string {
  const j = r.json && typeof r.json === "object" ? (r.json as Record<string, unknown>) : null;
  if (j) {
    if (Array.isArray(j.errors)) {
      const msgs = j.errors.map((e) => text((e as Record<string, unknown>)?.message)).filter(Boolean);
      if (msgs.length) return msgs.join("; ");
    }
    if (typeof j.error === "string" && j.error) return j.error;
    if (typeof j.message === "string" && j.message) return j.message;
  }
  return r.text.slice(0, 300) || r.res.statusText || `HTTP ${r.res.status}`;
}

export function createReccoBeatsClient(options: ReccoBeatsClientOptions = {}): ReccoBeatsClient {
  const fetchImpl = options.fetch ?? defaultFetch();
  const base = (options.baseUrl ?? RECCOBEATS_API_URL).replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 15_000;
  const attempts = options.attempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 1_000;
  const batchDelayMs = options.batchDelayMs ?? 150;

  async function lookup<T>(
    path: string,
    spotifyIds: readonly string[],
    map: (spotifyId: string, raw: Record<string, unknown>) => T,
    o: LookupOptions,
  ): Promise<Map<string, T>> {
    const ids = [...new Set(spotifyIds.filter((id) => typeof id === "string" && /^[A-Za-z0-9]{22}$/.test(id)))];
    const out = new Map<string, T>();
    for (let i = 0; i < ids.length; i += RECCOBEATS_MAX_IDS) {
      if (i > 0 && batchDelayMs > 0) await sleep(batchDelayMs, o.signal);
      const batch = ids.slice(i, i + RECCOBEATS_MAX_IDS);
      const url = withQuery(`${base}${path}`, { ids: batch.join(",") });
      const r = await request(fetchImpl, url, { signal: o.signal, headers: { Accept: "application/json" } }, {
        timeoutMs,
        attempts,
        baseDelayMs,
        label: "ReccoBeats request",
        error: (res, u) => {
          const after = res.res.headers?.get?.("retry-after");
          const secs = after != null && after.trim() !== "" && Number.isFinite(Number(after)) ? Number(after) : undefined;
          return new ReccoBeatsError(`ReccoBeats ${path} failed (${res.res.status}): ${said(res)}`, {
            status: res.res.status,
            body: res.json ?? res.text,
            url: u,
            retryAfterMs: secs === undefined ? undefined : secs * 1000,
          });
        },
      });
      const content = (r.json as { content?: unknown } | null)?.content;
      if (Array.isArray(content)) {
        const asked = new Set(batch);
        for (const raw of content) {
          if (!raw || typeof raw !== "object") continue;
          const sid = spotifyIdFromHref((raw as Record<string, unknown>).href);
          // Only the tracks asked about, and the first answer for each.
          if (sid && asked.has(sid) && !out.has(sid)) out.set(sid, map(sid, raw as Record<string, unknown>));
        }
      }
      o.onProgress?.(Math.min(i + batch.length, ids.length), ids.length);
    }
    return out;
  }

  return {
    audioFeatures: (ids, o = {}) => lookup("/audio-features", ids, toFeatures, o),
    tracks: (ids, o = {}) => lookup("/track", ids, toTrack, o),
  };
}
