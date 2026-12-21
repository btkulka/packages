// Browser-safe HTTP plumbing: global fetch (or an injected one), a per-request
// timeout, text-first JSON parsing and readable errors. No node:* imports and no
// Buffer, so album-choice-ranker (a Vite web app) can load this file.

/** The part of a fetch Response this package reads. A real Response fits. */
export interface FetchLikeResponse {
  ok: boolean;
  status: number;
  statusText?: string;
  /** Optional so hand-written test stubs can leave it out. */
  headers?: { get(name: string): string | null } | null;
  text(): Promise<string>;
}

/** The part of RequestInit this package sends. */
export interface FetchLikeInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

/** Global fetch fits this; so does a stub `(url) => ({ ok, status, text })`. */
export type FetchLike = (url: string, init?: FetchLikeInit) => Promise<FetchLikeResponse>;

/** Any failed Spotify call. `status` is the HTTP status, or 0 for timeouts and network errors. */
export class SpotifyApiError extends Error {
  readonly status: number;
  /** The parsed JSON error body, or the raw text when it wasn't JSON. */
  readonly body: unknown;
  constructor(status: number, message: string, body?: unknown, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SpotifyApiError";
    this.status = status;
    this.body = body;
  }
}

/**
 * Spotify asked the app to wait longer than it waits out (a Retry-After over maxRetryAfterSeconds, or the 429s ran
 * out), or a call came before that wait was over, and then nothing was sent. `until` is when Spotify takes calls
 * again (epoch ms). Calling before then only keeps the app rate limited.
 */
export class SpotifyRateLimitError extends SpotifyApiError {
  /** When Spotify takes calls again, epoch ms. */
  readonly until: number;
  constructor(until: number, body?: unknown) {
    super(429, `Spotify asked to wait ${waitWords(until - Date.now())} before the next call (rate limited).`, body);
    this.name = "SpotifyRateLimitError";
    this.until = until;
  }
}

/** True for a SpotifyRateLimitError: wait until `err.until` before calling Spotify again. */
export function isSpotifyRateLimitError(err: unknown): err is SpotifyRateLimitError {
  return err instanceof SpotifyRateLimitError;
}

/** "40 s", "12 min", "3 h 5 min". */
function waitWords(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/**
 * Wraps the global fetch in a closure. Storing `globalThis.fetch` on an object and
 * calling it as a method throws "Illegal invocation" in browsers.
 */
export function defaultFetch(): FetchLike {
  return (url, init) => {
    if (typeof globalThis.fetch !== "function") {
      return Promise.reject(new SpotifyApiError(0, "No global fetch is available in this runtime; pass `fetch` in the options."));
    }
    return globalThis.fetch(url, init as RequestInit) as Promise<FetchLikeResponse>;
  };
}

export interface SendResult {
  res: FetchLikeResponse;
  text: string;
  json: unknown;
}

/** One request with a timeout. Reads the body as text and parses JSON when it can. */
export async function send(
  fetchImpl: FetchLike,
  url: string,
  init: FetchLikeInit,
  timeoutMs: number,
): Promise<SendResult> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let res: FetchLikeResponse;
  let text: string;
  try {
    res = await fetchImpl(url, { ...init, signal: ac.signal });
    text = await res.text();
  } catch (err) {
    if (ac.signal.aborted) {
      throw new SpotifyApiError(0, `Spotify request to ${hostOf(url)} timed out after ${timeoutMs}ms`, undefined, { cause: err });
    }
    if (err instanceof SpotifyApiError) throw err;
    throw new SpotifyApiError(0, `Spotify request to ${hostOf(url)} failed: ${messageOf(err)}`, undefined, { cause: err });
  } finally {
    clearTimeout(timer);
  }
  let json: unknown = undefined;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  return { res, text, json };
}

/** `label (status): what the provider said`, covering both token-endpoint and Web API error shapes. */
export function errorFrom(label: string, r: SendResult): SpotifyApiError {
  return new SpotifyApiError(r.res.status, `${label} (${r.res.status}): ${providerMessage(r)}`, r.json ?? r.text);
}

function providerMessage({ res, text, json }: SendResult): string {
  if (json && typeof json === "object") {
    const j = json as Record<string, unknown>;
    const err = j.error;
    // Token endpoint: { error: "invalid_client", error_description: "Invalid client" }
    if (typeof err === "string") {
      return typeof j.error_description === "string" && j.error_description ? `${err}: ${j.error_description}` : err;
    }
    // Web API: { error: { status: 404, message: "Non existing id" } }
    if (err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string") {
      return (err as { message: string }).message;
    }
    if (typeof j.message === "string" && j.message) return j.message;
  }
  if (text) return text.slice(0, 300);
  return res.statusText || `HTTP ${res.status}`;
}

/** Seconds to wait from a Retry-After header (delta-seconds or an HTTP date), capped. */
export function retryAfterSeconds(res: FetchLikeResponse, fallback: number, cap: number = Infinity): number {
  const raw = res.headers?.get?.("retry-after");
  let secs = fallback;
  if (raw != null && raw.trim() !== "") {
    const n = Number(raw);
    if (Number.isFinite(n)) secs = n;
    else {
      const at = Date.parse(raw);
      if (Number.isFinite(at)) secs = (at - Date.now()) / 1000;
    }
  }
  return Math.min(Math.max(0, secs), cap);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** UTF-8 safe base64 without Buffer or btoa, so it behaves the same in Node and browsers. */
export function base64(input: string): string {
  return base64Bytes(new TextEncoder().encode(input));
}

/** Standard base64 (with padding) of raw bytes. */
export function base64Bytes(bytes: Uint8Array): string {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const n = (a << 16) | (b << 8) | c;
    out += abc[(n >> 18) & 63]! + abc[(n >> 12) & 63]!;
    out += i + 1 < bytes.length ? abc[(n >> 6) & 63]! : "=";
    out += i + 2 < bytes.length ? abc[n & 63]! : "=";
  }
  return out;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
