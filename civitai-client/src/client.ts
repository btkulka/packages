// The Civitai REST API (v1): model search, a model, a version (by id or by a file's SHA256), example images, articles,
// and a token check. Built on http-kit: a per-attempt timeout, retries for a 429 (after Retry-After), a 5xx and a
// dropped connection, never for another 4xx or an abort. The token goes as `Authorization: Bearer` to the API host
// only. Browser-safe: no node:* imports.

import { defaultFetch, request, retryAfterSeconds, send, type FetchLike, type RetryOptions, type SendResult } from "@btkulka/http-kit";
import { CivitaiError, codeForStatus, toCivitaiError } from "./errors.js";
import { toSearchHit, tokenProblem, type SearchHit } from "./pick.js";
import type {
  ArticleSearchParams,
  CivitaiArticle,
  CivitaiImage,
  CivitaiModel,
  CivitaiModelType,
  CivitaiModelVersion,
  CivitaiPage,
  ImageSearchParams,
  ModelSearchParams,
} from "./types.js";

/** The host of a URL, lower case; "" when it isn't one. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "";
  }
}

export const CIVITAI_API_URL = "https://civitai.com/api/v1";
/**
 * The site for links. Since Apr 15 2026 civitai.com hides mature models and civitai.red shows them; the API answers
 * the same on both hosts.
 */
export const CIVITAI_SITE = "https://civitai.com";
export const CIVITAI_RED_SITE = "https://civitai.red";
export const USER_AGENT = "btkulka-civitai-client/0.1";

export interface CivitaiClientOptions {
  /** A Civitai API key (civitai.com › account settings › API Keys). Optional: search and lookups work without one. */
  token?: string | null;
  /** Default global fetch. */
  fetch?: FetchLike;
  /** Default https://civitai.com/api/v1. */
  baseUrl?: string;
  /** Default "btkulka-civitai-client/0.1". */
  userAgent?: string;
  /** Per attempt. Default 30 000. */
  timeoutMs?: number;
  /** Retries for reads. Default 4 attempts, 1 s doubling. */
  retry?: Omit<RetryOptions, "signal">;
}

export interface CallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** What `search` takes: orson's browser filters. `type` and `baseModel` are single-value shorthands. */
export type SearchOptions = ModelSearchParams & {
  type?: CivitaiModelType;
  baseModel?: string;
};

export interface TokenStatus {
  ok: boolean;
  message: string;
}

export interface CivitaiClient {
  /** The token, trimmed, or null. */
  readonly token: string | null;
  readonly baseUrl: string;
  /** GET /models: a page of models with all their versions. */
  searchModels(params?: ModelSearchParams, o?: CallOptions): Promise<CivitaiPage<CivitaiModel>>;
  /** GET /models as SearchHits (each model's newest version). */
  search(opts: SearchOptions, o?: CallOptions): Promise<SearchHit[]>;
  /** GET /models/:id: the model with its description (the prompting guide) and every version. */
  model(id: number, o?: CallOptions): Promise<CivitaiModel>;
  /** GET /models/:id, or null on a 404. */
  findModel(id: number, o?: CallOptions): Promise<CivitaiModel | null>;
  /** GET /model-versions/:id: files with hashes and download URLs, trained words, the parent model's name. */
  version(id: number, o?: CallOptions): Promise<CivitaiModelVersion>;
  /** GET /model-versions/by-hash/:hash (SHA256, or AutoV1/V2/CRC32/BLAKE3): null when Civitai doesn't know the file. */
  versionByHash(hash: string, o?: CallOptions): Promise<CivitaiModelVersion | null>;
  /** GET /images: example images with their generation settings (`meta`). */
  images(params?: ImageSearchParams, o?: CallOptions): Promise<CivitaiPage<CivitaiImage>>;
  /** GET /articles. */
  articles(params?: ArticleSearchParams, o?: CallOptions): Promise<CivitaiPage<CivitaiArticle>>;
  /** GET /articles/:id. */
  article(id: number, o?: CallOptions): Promise<CivitaiArticle>;
  /** Any other GET under the API root; arrays in `query` become repeated parameters. */
  get<T = unknown>(path: string, query?: Record<string, unknown>, o?: CallOptions): Promise<T>;
  /**
   * Whether Civitai takes the token: GET /models?favorites=true&limit=1 needs one (401 without a good one). A
   * badly pasted token is caught before any request. Never throws.
   */
  testToken(o?: CallOptions): Promise<TokenStatus>;
  /** The headers this client sends to `url`: Authorization only when it's the API host. */
  headersFor(url: string): Record<string, string>;
}

/** A query string from params: undefined and "" left out, arrays repeated, booleans as "true" / "false". */
export function queryString(params: Record<string, unknown> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) for (const x of v) q.append(k, String(x));
    else q.set(k, String(v));
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Civitai's error text: `{ error }`, `{ message }`, or the body. */
function civitaiMessage(r: SendResult): string {
  const j = r.json && typeof r.json === "object" ? (r.json as { error?: unknown; message?: unknown }) : undefined;
  const said = typeof j?.error === "string" ? j.error : typeof j?.message === "string" ? j.message : r.text.replace(/\s+/g, " ").slice(0, 300);
  return said || r.res.statusText || `HTTP ${r.res.status}`;
}

export function createCivitaiClient(options: CivitaiClientOptions = {}): CivitaiClient {
  const token = options.token?.trim() || null;
  const baseUrl = (options.baseUrl ?? CIVITAI_API_URL).replace(/\/+$/, "");
  const apiHost = hostOf(baseUrl);
  const fetchImpl = options.fetch ?? defaultFetch();
  const ua = options.userAgent ?? USER_AGENT;
  const retryOpts: Omit<RetryOptions, "signal"> = { attempts: 4, baseDelayMs: 1000, ...options.retry };

  const headersFor = (url: string): Record<string, string> => {
    const h: Record<string, string> = { Accept: "application/json", "User-Agent": ua };
    if (token && hostOf(url) === apiHost) h.Authorization = `Bearer ${token}`;
    return h;
  };

  async function getJson<T>(path: string, query: Record<string, unknown> | undefined, o: CallOptions = {}, label = "Civitai"): Promise<T> {
    const url = `${baseUrl}${path.startsWith("/") ? path : `/${path}`}${queryString(query)}`;
    try {
      const r = await request(fetchImpl, url, { method: "GET", headers: headersFor(url) }, {
        ...retryOpts,
        label,
        signal: o.signal,
        timeoutMs: o.timeoutMs ?? options.timeoutMs,
        error: (res, u) => {
          const after = retryAfterSeconds(res.res);
          return new CivitaiError(codeForStatus(res.res.status), `${label} ${path} failed (${res.res.status}): ${civitaiMessage(res)}`, {
            status: res.res.status,
            body: res.json ?? res.text,
            url: u,
            retryAfterMs: after == null ? undefined : after * 1000,
          });
        },
      });
      return r.json as T;
    } catch (err) {
      throw toCivitaiError(err);
    }
  }

  const orNull = async <T>(p: Promise<T>): Promise<T | null> => {
    try {
      return await p;
    } catch (err) {
      if (err instanceof CivitaiError && err.code === "not-found") return null;
      throw err;
    }
  };

  const page = <T>(raw: unknown): CivitaiPage<T> => {
    const r = (raw ?? {}) as CivitaiPage<T>;
    return { items: Array.isArray(r.items) ? r.items : [], metadata: r.metadata };
  };

  const client: CivitaiClient = {
    token,
    baseUrl,
    headersFor,
    async searchModels(params = {}, o) {
      return page<CivitaiModel>(await getJson("/models", params, o, "Civitai search"));
    },
    async search(opts, o) {
      const { type, baseModel, types, baseModels, ...rest } = opts;
      const p: ModelSearchParams = { ...rest, types: types ?? type, baseModels: baseModels ?? baseModel, limit: opts.limit ?? 20 };
      const { items } = await client.searchModels(p, o);
      return items.map(toSearchHit).filter((h): h is SearchHit => h !== null);
    },
    model: (id, o) => getJson(`/models/${id}`, undefined, o, "Civitai model"),
    findModel: (id, o) => orNull(getJson<CivitaiModel>(`/models/${id}`, undefined, o, "Civitai model")),
    version: (id, o) => getJson(`/model-versions/${id}`, undefined, o, "Civitai version"),
    versionByHash: (hash, o) => orNull(getJson<CivitaiModelVersion>(`/model-versions/by-hash/${encodeURIComponent(hash.trim().toLowerCase())}`, undefined, o, "Civitai by-hash")),
    async images(params = {}, o) {
      return page<CivitaiImage>(await getJson("/images", params, o, "Civitai images"));
    },
    async articles(params = {}, o) {
      return page<CivitaiArticle>(await getJson("/articles", params, o, "Civitai articles"));
    },
    article: (id, o) => getJson(`/articles/${id}`, undefined, o, "Civitai article"),
    get: (path, query, o) => getJson(path, query, o),
    async testToken(o = {}) {
      if (!token) return { ok: false, message: "No token: make one at civitai.com › account settings › API Keys." };
      const problem = tokenProblem(options.token ?? "");
      if (problem) return { ok: false, message: problem };
      const url = `${baseUrl}/models?favorites=true&limit=1`;
      try {
        const r = await send(fetchImpl, url, { headers: headersFor(url) }, { signal: o.signal, timeoutMs: o.timeoutMs ?? options.timeoutMs ?? 15_000, label: "Civitai token check" });
        if (r.res.ok) return { ok: true, message: "Civitai accepted the token." };
        if (r.res.status === 401 || r.res.status === 403) return { ok: false, message: `Civitai refused the token (HTTP ${r.res.status}): ${civitaiMessage(r)}` };
        // Not an auth answer: the favorites filter may have changed. A plain call with the header is the fallback.
        const basic = `${baseUrl}/models?limit=1`;
        const b = await send(fetchImpl, basic, { headers: headersFor(basic) }, { signal: o.signal, timeoutMs: o.timeoutMs ?? options.timeoutMs ?? 15_000, label: "Civitai token check" });
        if (b.res.ok) return { ok: true, message: `Probably fine: the favorites check answered ${r.res.status}, a plain call with the token worked.` };
        return { ok: false, message: `Civitai answered ${r.res.status}: ${civitaiMessage(r)}` };
      } catch (err) {
        return { ok: false, message: `Couldn't reach Civitai: ${err instanceof Error ? err.message : String(err)}` };
      }
    },
  };
  return client;
}

/** A model's page on the site (`site` default civitai.com; civitai.red shows mature models), with a version when given. */
export function modelUrl(modelId: number, versionId?: number | null, site: string = CIVITAI_SITE): string {
  return `${site.replace(/\/+$/, "")}/models/${modelId}${versionId ? `?modelVersionId=${versionId}` : ""}`;
}

