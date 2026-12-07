// GitHub's REST API as Ben's apps call it: a personal access token in, and the calls a dashboard makes. Built
// on @btkulka/http-kit: a per-attempt timeout, the caller's AbortSignal, a 5xx or a dropped connection that
// backs off, an abort or a 4xx never retried. A rate limit is never waited out either: GitHub's last a minute
// or an hour, so it's thrown (`rateLimited`, `retryAfterMs`) for the app to come back later. Browser-safe.

import { defaultFetch, isRetryable, retry, send, withQuery, type FetchLike, type FormFields, type SendResult } from "@btkulka/http-kit";
import { GitHubAuthError, GitHubError, githubError, invalid, ssoPartialOf, wrap } from "./errors.js";
import type { GitHubIssue, GitHubNotification, GitHubSearchResult, GitHubUser } from "./types.js";

export const GITHUB_API_URL = "https://api.github.com";
/** The `X-GitHub-Api-Version` every request names: GitHub's default, supported until at least 2028. */
export const GITHUB_API_VERSION = "2022-11-28";
/** GitHub's ceiling on `per_page` for search. */
export const MAX_SEARCH_PAGE_SIZE = 100;
/** GitHub's ceiling on `per_page` for notifications. */
export const MAX_NOTIFICATIONS_PAGE_SIZE = 50;

export interface GitHubClientOptions {
  /** A personal access token (classic `ghp_…`, or fine-grained `github_pat_…`). Empty: every call throws GitHubAuthError without a request. */
  token: string | null | undefined;
  /** Defaults to the global fetch. `(url, init) => Promise<{ ok, status, headers?, text() }>` is enough. */
  fetch?: FetchLike;
  /** Default https://api.github.com; GitHub Enterprise Server is `https://<host>/api/v3`. */
  baseUrl?: string;
  /** The `X-GitHub-Api-Version` header. Default 2022-11-28. */
  apiVersion?: string;
  /** A `User-Agent` header, which GitHub wants on every request. Default none: Node's fetch and browsers send their own. */
  userAgent?: string;
  /** Per attempt. Default 15 000. */
  timeoutMs?: number;
  /** Attempts in all for a 5xx, a timeout or a dropped connection. Default 3. A rate limit is never retried. */
  attempts?: number;
  /** The first backoff wait, doubled each retry. Default 1 000. */
  baseDelayMs?: number;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface SearchIssuesOptions extends CallOptions {
  /** 1 to 100. GitHub's default is 30. */
  perPage?: number;
  /** From 1. Only the first 1 000 results can be paged to. */
  page?: number;
  /** `created`, `updated`, `comments`, `reactions`, `interactions`… Default GitHub's best match. */
  sort?: string;
  /** With `sort` only. GitHub's default is desc. */
  order?: "asc" | "desc";
}

export interface IssueCount {
  /** Every match (`total_count`). */
  count: number;
  /** GitHub's search timed out and the count may be short (`incomplete_results`). */
  incomplete: boolean;
  /** Orgs whose matches were left out because the token isn't authorized for their SAML SSO. */
  ssoOrganizations?: number[];
}

export interface NotificationsOptions extends CallOptions {
  /** Read ones too. Default false: unread only. */
  all?: boolean;
  /** Only threads Ben takes part in or was mentioned in. Default false. */
  participating?: boolean;
  /** 1 to 50. GitHub's default is 50. */
  perPage?: number;
  /** From 1. */
  page?: number;
  /** Only threads updated after this instant. */
  since?: Date | string;
  /** Only threads updated before this instant. */
  before?: Date | string;
}

export interface UnreadCountOptions extends CallOptions {
  /** Only threads Ben takes part in or was mentioned in. Default false. */
  participating?: boolean;
  /**
   * Ask without If-Modified-Since. By default the count is asked again with the last answer's Last-Modified,
   * and a 304 (nothing changed; free, not counted against the rate limit) gives the last count.
   */
  fresh?: boolean;
}

export interface GitHubClient {
  /** `GET /user`: who the token signs in as. Kept after the first success, so asking again costs nothing. */
  user(options?: CallOptions): Promise<GitHubUser>;
  /** `GET /search/issues`: one page of issues and pull requests (`is:pr`, `is:issue` in `q`). 30 searches a minute. */
  searchIssues(q: string, options?: SearchIssuesOptions): Promise<GitHubSearchResult<GitHubIssue>>;
  /** How many issues or pull requests match: a search of one item per page. 30 searches a minute. */
  countIssues(q: string, options?: CallOptions): Promise<IssueCount>;
  /** `GET /notifications`: one page of notification threads, newest first. Needs a classic token. */
  notifications(options?: NotificationsOptions): Promise<GitHubNotification[]>;
  /** How many unread notification threads there are: one per page, and the last page's number. Needs a classic token. */
  unreadNotificationCount(options?: UnreadCountOptions): Promise<number>;
  /** GitHub's `X-Poll-Interval` from the last notifications answer: the fewest seconds to wait before asking again. */
  readonly pollIntervalSeconds: number | null;
  /** Any other call: `request("GET", "/repos/o/r/pulls")`, `request("POST", "/repos/o/r/issues", { title })`. `path` is under baseUrl. */
  request<T = unknown>(method: string, path: string, body?: unknown, options?: CallOptions): Promise<T>;
}

interface CallInit extends CallOptions {
  query?: FormFields;
  body?: unknown;
  headers?: Record<string, string>;
  /** A 304 is an answer, not a failure (a request with If-Modified-Since). */
  notModifiedOk?: boolean;
}

const clamp = (n: number | undefined, max: number) => (n == null || !Number.isFinite(n) ? undefined : Math.max(1, Math.min(max, Math.floor(n))));
const page = (n: number | undefined) => (n == null || !Number.isFinite(n) ? undefined : Math.max(1, Math.floor(n)));
const instant = (at: Date | string | undefined) => (at instanceof Date ? at.toISOString() : at || undefined);

/** A rate limit waits a minute or an hour; everything else http-kit retries (5xx, timeouts, dropped connections) is retried. */
const retryable = (err: unknown) => isRetryable(err) && !(err instanceof GitHubError && err.rateLimited);

/** The page number in a Link header's `rel="last"` address, or undefined when there's none. */
export function lastPage(link: string | null | undefined): number | undefined {
  if (!link) return undefined;
  for (const part of link.split(",")) {
    const m = /<([^>]*)>\s*;\s*rel="?last"?/i.exec(part);
    if (!m) continue;
    const n = Number(/[?&]page=(\d+)/.exec(m[1]!)?.[1]);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  }
  return undefined;
}

export function createGitHubClient(options: GitHubClientOptions): GitHubClient {
  const token = (options.token ?? "").trim();
  const fetchImpl = options.fetch ?? defaultFetch();
  const baseUrl = (options.baseUrl ?? GITHUB_API_URL).replace(/\/+$/, "");
  const apiVersion = options.apiVersion ?? GITHUB_API_VERSION;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  const baseDelayMs = options.baseDelayMs ?? 1_000;

  const urlFor = (path: string): string => {
    if (path.startsWith(`${baseUrl}/`)) return path;
    if (/^[a-z][a-z0-9+.-]*:/i.test(path)) throw invalid(`Not calling ${path}: it isn't under ${baseUrl}, and the token only goes there.`);
    return `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  };

  async function call(method: string, path: string, init: CallInit = {}): Promise<SendResult> {
    if (!token) throw new GitHubAuthError("No GitHub token: pass a personal access token as `token`.");
    const base = urlFor(path);
    const url = withQuery(base, init.query);
    const apiPath = base.slice(baseUrl.length).split("?")[0]!;
    const label = `GitHub ${method} ${apiPath}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": apiVersion,
      ...init.headers,
    };
    if (options.userAgent) headers["User-Agent"] = options.userAgent;
    let body: string | undefined;
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.body);
    }
    const { signal } = init;
    try {
      return await retry(
        async () => {
          const r = await send(fetchImpl, url, { method, headers, body }, { timeoutMs, signal, label });
          if (r.res.ok || (init.notModifiedOk && r.res.status === 304)) return r;
          throw githubError(r, url, apiPath);
        },
        { attempts, baseDelayMs, signal, retryable },
      );
    } catch (err) {
      throw wrap(err);
    }
  }

  let me: Promise<GitHubUser> | undefined;
  const user = (o: CallOptions = {}): Promise<GitHubUser> => {
    if (!me) {
      me = call("GET", "/user", o).then((r) => r.json as GitHubUser);
      me.catch(() => (me = undefined));
    }
    return me;
  };

  const searchIssues = async (q: string, o: SearchIssuesOptions = {}): Promise<GitHubSearchResult<GitHubIssue>> => {
    if (!q.trim()) throw invalid("A GitHub search needs a query (`q`): `is:pr is:open review-requested:@me`, say.");
    const r = await call("GET", "/search/issues", {
      signal: o.signal,
      query: { q: q.trim(), per_page: clamp(o.perPage, MAX_SEARCH_PAGE_SIZE), page: page(o.page), sort: o.sort || undefined, order: o.sort ? o.order : undefined },
    });
    const j = (r.json ?? {}) as Partial<GitHubSearchResult<GitHubIssue>>;
    const out: GitHubSearchResult<GitHubIssue> = {
      ...j,
      total_count: typeof j.total_count === "number" ? j.total_count : 0,
      incomplete_results: j.incomplete_results === true,
      items: Array.isArray(j.items) ? j.items : [],
    };
    const sso = ssoPartialOf(r.res.headers?.get?.("x-github-sso") ?? null);
    if (sso) out.ssoOrganizations = sso;
    return out;
  };

  let poll: number | null = null;
  const notePoll = (r: SendResult) => {
    const n = Number(r.res.headers?.get?.("x-poll-interval"));
    if (Number.isFinite(n) && n > 0) poll = n;
  };

  const notifications = async (o: NotificationsOptions = {}): Promise<GitHubNotification[]> => {
    const r = await call("GET", "/notifications", {
      signal: o.signal,
      query: {
        all: o.all ? "true" : undefined,
        participating: o.participating ? "true" : undefined,
        per_page: clamp(o.perPage, MAX_NOTIFICATIONS_PAGE_SIZE),
        page: page(o.page),
        since: instant(o.since),
        before: instant(o.before),
      },
    });
    notePoll(r);
    return Array.isArray(r.json) ? (r.json as GitHubNotification[]) : [];
  };

  /** The last unread count and its Last-Modified, per `participating`. */
  const counted = new Map<boolean, { count: number; lastModified: string }>();

  const unreadNotificationCount = async (o: UnreadCountOptions = {}): Promise<number> => {
    const participating = o.participating === true;
    const last = o.fresh ? undefined : counted.get(participating);
    const r = await call("GET", "/notifications", {
      signal: o.signal,
      query: { participating: participating ? "true" : undefined, per_page: 1 },
      headers: last ? { "If-Modified-Since": last.lastModified } : undefined,
      notModifiedOk: last !== undefined,
    });
    notePoll(r);
    if (r.res.status === 304 && last) return last.count;
    const items = Array.isArray(r.json) ? r.json.length : 0;
    const count = lastPage(r.res.headers?.get?.("link")) ?? items;
    const lastModified = r.res.headers?.get?.("last-modified");
    if (lastModified) counted.set(participating, { count, lastModified });
    else counted.delete(participating);
    return count;
  };

  return {
    user,
    searchIssues,
    countIssues: async (q, o = {}) => {
      const r = await searchIssues(q, { perPage: 1, signal: o.signal });
      const out: IssueCount = { count: r.total_count, incomplete: r.incomplete_results };
      if (r.ssoOrganizations) out.ssoOrganizations = r.ssoOrganizations;
      return out;
    },
    notifications,
    unreadNotificationCount,
    get pollIntervalSeconds() {
      return poll;
    },
    request: async <T = unknown>(method: string, path: string, body?: unknown, o: CallOptions = {}) => {
      const r = await call(method.toUpperCase(), path, { body, signal: o.signal });
      return r.json as T;
    },
  };
}
