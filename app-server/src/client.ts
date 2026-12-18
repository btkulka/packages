import { HttpError, defaultFetch, request, type FetchLike, type FetchLikeInit, type FetchLikeResponse, type SendResult } from "@btkulka/http-kit";

// The page's side of an app-server app: its calls to its own API. Browser-safe, like http-kit under it: no
// node:* imports, nothing from the server half of this package (import it as "@btkulka/app-server/client").
//
// Every call has a timeout; reads ride out a server restart (the dev server under `tsx watch`, a phone's Wi-Fi
// blinking) by trying again; writes run once, since a write that landed must never land twice. A failure is an
// HttpError carrying the server's own `{ error }` message, which is what the app's toasts show.

/** The server's `{ error }` message (or the status text) as an HttpError with the status, the body and the URL. */
export function apiError(r: SendResult, url: string): HttpError {
  const said = r.json && typeof r.json === "object" && "error" in r.json ? String((r.json as { error: unknown }).error) : r.res.statusText || "Request failed";
  return new HttpError(said, { status: r.res.status, body: r.json ?? r.text, url });
}

/** No answer at all: the dev server restarting, or the phone's Wi-Fi blinking. */
export function unreachable(e: unknown): boolean {
  return e instanceof HttpError && e.kind === "network";
}

/** What a toast says for anything thrown. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** A write's batch in the server's undo log (the x-change-batch header) and its line (x-change-label), for an Undo. */
export interface Change {
  batch: number;
  label: string;
}

/** A file's bytes sent as the body (a photo, an export), in place of JSON. */
export interface Upload {
  body: Blob | ArrayBuffer | Uint8Array;
  /** content-type. Default the Blob's type, else application/octet-stream. */
  type?: string;
  /** Sent as x-filename (URI-encoded). */
  name?: string;
}

export interface CallOptions {
  /** Per attempt. Default the client's timeoutMs (30s), or 120s for an upload. */
  timeoutMs?: number;
  /** Tries in all. Default: the client's getAttempts for a GET, 1 for anything else. */
  attempts?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Send these bytes as the body instead of `body` as JSON. */
  upload?: Upload;
}

export interface ApiClientOptions {
  /** Put before every path ("" by default: the page and the API share an origin). */
  base?: string;
  /** Default the global fetch. */
  fetch?: FetchLike;
  /** Per attempt. Default 30 000. */
  timeoutMs?: number;
  /** Tries for a GET while the server isn't answering. Default 4. */
  getAttempts?: number;
  /** The first wait between those tries; it doubles with jitter. Default 500. */
  baseDelayMs?: number;
  /** Headers on every call. */
  headers?: Record<string, string> | (() => Record<string, string>);
  /**
   * The message for a call that got no answer at all after its tries ("Lift Planner's server isn't answering.").
   * Left out: http-kit's own ("Request to … failed: …"). The error stays kind "network".
   */
  unreachableMessage?: string;
  /** Every answer, after it came back OK (read a header of your own). */
  onResponse?: (res: FetchLikeResponse, info: { method: string; path: string }) => void;
}

export interface ApiClient {
  /** A call: `call<Item[]>("GET", "/api/items")`, `call("PATCH", "/api/items/3", { done: true })`. Resolves to the JSON answer (null when empty). */
  call<T = unknown>(method: string, path: string, body?: unknown, options?: CallOptions | number): Promise<T>;
  get<T = unknown>(path: string, options?: CallOptions): Promise<T>;
  post<T = unknown>(path: string, body?: unknown, options?: CallOptions): Promise<T>;
  put<T = unknown>(path: string, body?: unknown, options?: CallOptions): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown, options?: CallOptions): Promise<T>;
  del<T = unknown>(path: string, body?: unknown, options?: CallOptions): Promise<T>;
  /**
   * The change the latest write made (its x-change-batch and x-change-label headers), once: the next call
   * returns null until another write names one. Call it before a write to clear, and after to read.
   */
  takeChange(): Change | null;
}

const bytesOf = (b: Upload["body"]): unknown => b;

/** The page's client for its own API. One per app, usually: `const { call } = createApiClient()`. */
export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const base = options.base ?? "";
  const baseFetch = options.fetch ?? defaultFetch();
  let lastChange: Change | null = null;

  const call = async <T>(method: string, path: string, body?: unknown, opts: CallOptions | number = {}): Promise<T> => {
    const o: CallOptions = typeof opts === "number" ? { timeoutMs: opts } : opts;
    const m = method.toUpperCase();
    const extra = typeof options.headers === "function" ? options.headers() : options.headers;
    const headers: Record<string, string> = { ...extra, ...o.headers };
    let fetchImpl: FetchLike = baseFetch;
    let payload: string | undefined;
    if (o.upload) {
      const up = o.upload;
      headers["content-type"] = up.type ?? (typeof Blob !== "undefined" && up.body instanceof Blob && up.body.type ? up.body.type : "application/octet-stream");
      if (up.name) headers["x-filename"] = encodeURIComponent(up.name);
      // http-kit sends text bodies; the bytes go to fetch as they are.
      fetchImpl = (url, init?: FetchLikeInit) => baseFetch(url, { ...init, body: bytesOf(up.body) as string });
    } else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    let r: SendResult;
    try {
      r = await request(fetchImpl, base + path, { method: m, headers, body: payload, signal: o.signal }, {
        attempts: o.attempts ?? (m === "GET" ? (options.getAttempts ?? 4) : 1),
        baseDelayMs: options.baseDelayMs ?? 500,
        retryable: unreachable,
        timeoutMs: o.timeoutMs ?? (o.upload ? 120_000 : (options.timeoutMs ?? 30_000)),
        error: apiError,
      });
    } catch (e) {
      if (options.unreachableMessage && unreachable(e)) throw new HttpError(options.unreachableMessage, { kind: "network", url: (e as HttpError).url, cause: e });
      throw e;
    }
    if (m !== "GET") {
      const batch = Number(r.res.headers?.get("x-change-batch"));
      if (batch > 0) lastChange = { batch, label: decodeURIComponent(r.res.headers?.get("x-change-label") ?? "") };
    }
    options.onResponse?.(r.res, { method: m, path });
    return (r.json ?? null) as T;
  };

  return {
    call,
    get: (path, o) => call("GET", path, undefined, o),
    post: (path, body, o) => call("POST", path, body, o),
    put: (path, body, o) => call("PUT", path, body, o),
    patch: (path, body, o) => call("PATCH", path, body, o),
    del: (path, body, o) => call("DELETE", path, body, o),
    takeChange: () => {
      const c = lastChange;
      lastChange = null;
      return c;
    },
  };
}

export { HttpError };
