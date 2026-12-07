// Bitbucket Cloud's REST API 2.0 as Ben's apps call it: the Atlassian account email and an API token
// in (Basic auth; app passwords ended on July 28 2026), and the calls they make. Built on
// @btkulka/http-kit: a per-attempt timeout, the caller's AbortSignal, a 429 that waits out
// Retry-After, a 5xx or a dropped connection that backs off, an abort or another 4xx never retried.
// Browser-safe: no node:*.

import { HttpError, basicAuth, defaultFetch, request, type FetchLike } from "@btkulka/http-kit";
import { BitbucketAuthError, bitbucketError, invalid, wrap } from "./errors.js";
import { eachLimited, waitingOn } from "./review.js";
import type { BitbucketPage, BitbucketPullRequest, BitbucketPullRequestState, BitbucketRepository, BitbucketUser } from "./types.js";

export const BITBUCKET_API_URL = "https://api.bitbucket.org/2.0";
/** Bitbucket's own page of your pull requests: the ones you opened and the ones you review, every workspace. */
export const BITBUCKET_PULL_REQUESTS_URL = "https://bitbucket.org/dashboard/pullrequests";
/** Bitbucket's ceiling on `pagelen` for repositories; pull requests stop at 50. */
export const MAX_PAGELEN = 100;
const MAX_PR_PAGELEN = 50;
/** Bitbucket's floor on `pagelen`. */
const MIN_PAGELEN = 10;
/** What a review queue asks for on top of each pull request's usual fields. */
const REVIEW_FIELDS = "+values.participants,+values.reviewers";

/** Bitbucket's page of your pull requests, for a tile's link. */
export function bitbucketPullRequestsUrl(): string {
  return BITBUCKET_PULL_REQUESTS_URL;
}

export interface BitbucketClientOptions {
  /** The Atlassian account's email (not the Bitbucket username): the Basic-auth user. Empty: every call throws BitbucketAuthError without a request. */
  email: string | null | undefined;
  /** An API token with Bitbucket scopes (read:user, read:workspace, read:repository, read:pullrequest). */
  token: string | null | undefined;
  /** Defaults to the global fetch. `(url, init) => Promise<{ ok, status, headers?, text() }>` is enough. */
  fetch?: FetchLike;
  /** Default https://api.bitbucket.org/2.0 */
  baseUrl?: string;
  /** Per attempt. Default 15 000. */
  timeoutMs?: number;
  /** Attempts in all for a 429, a 5xx, a timeout or a dropped connection. Default 3. */
  attempts?: number;
  /** The first backoff wait, doubled each retry; a 429's Retry-After replaces it. Default 1 000. */
  baseDelayMs?: number;
  /** How long `reviewQueue` keeps a workspace's repository list. Default 30 minutes; 0 keeps nothing. */
  repoCacheMs?: number;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface RepositoriesOptions extends CallOptions {
  /** Only repositories you have this role on or above (member < contributor < admin < owner). */
  role?: "member" | "contributor" | "admin" | "owner";
  /** Bitbucket's query language: `name ~ "hub"`, `project.key = "WEB"`. */
  q?: string;
  /** A field, `-` in front for descending: `-updated_on`. */
  sort?: string;
  /** The most to return, following pages. Default 100. */
  max?: number;
}

export interface PullRequestsOptions extends CallOptions {
  /** Default Bitbucket's: OPEN. */
  state?: BitbucketPullRequestState;
  /** Bitbucket's query language: `reviewers.uuid="{…}"`, `author.uuid="{…}"`. */
  q?: string;
  /** Partial response: `+values.participants` adds to what comes back, `values.id,values.title` replaces it (and then pages stop: keep `next`). */
  fields?: string;
  /** The most to return, following pages. Default 100. */
  max?: number;
}

export interface AuthoredPullRequestsOptions extends CallOptions {
  /** Default OPEN. */
  state?: BitbucketPullRequestState;
  /** Whose: a uuid with braces or an account id. Default you (`user()`). */
  user?: string;
  /** The most to return, following pages. Default 100. */
  max?: number;
}

export interface ReviewQueueOptions extends CallOptions {
  /** The repositories to look in, `workspace/repo`. Given: `workspaces` isn't listed. */
  repos?: string[];
  /** Else each workspace's repositories you're a contributor on, most recently updated first. */
  workspaces?: string[];
  /** How many repositories per workspace. Default 30. */
  repoLimit?: number;
  /** Repositories asked at a time. Default 6. */
  concurrency?: number;
}

export interface ReviewQueue {
  /** Open pull requests where you're a reviewer, most recently updated first. */
  pullRequests: BitbucketPullRequest[];
  /** The ones waiting on you: you haven't approved or requested changes, you're not the author, and it isn't a draft. */
  waiting: BitbucketPullRequest[];
  /** The repositories looked in. */
  repos: string[];
  /** A repository (or a workspace whose list failed) and what went wrong; the rest still count. */
  errors: { repo: string; message: string }[];
}

export interface BitbucketClient {
  /** `GET /user`: who the email and token sign in as. Kept after the first success. */
  user(options?: CallOptions): Promise<BitbucketUser>;
  /** `GET /repositories/{workspace}`: a workspace's repositories, following pages up to `max`. */
  repositories(workspace: string, options?: RepositoriesOptions): Promise<BitbucketRepository[]>;
  /** `GET /repositories/{workspace}/{repo}/pullrequests`: following pages up to `max`. */
  pullRequests(repoFullName: string, options?: PullRequestsOptions): Promise<BitbucketPullRequest[]>;
  /** `GET /workspaces/{workspace}/pullrequests/{user}`: the pull requests someone (you) opened, across a workspace. */
  authoredPullRequests(workspace: string, options?: AuthoredPullRequestsOptions): Promise<BitbucketPullRequest[]>;
  /**
   * Open pull requests where you're a reviewer, across the given repositories (or each workspace's
   * repositories you're a contributor on, most recently updated first, up to `repoLimit`), at most
   * `concurrency` repositories at a time. Bitbucket has no workspace-wide way to ask this, so it's one
   * request per repository. A repository that fails goes in `errors`; the rest still count.
   */
  reviewQueue(options: ReviewQueueOptions): Promise<ReviewQueue>;
  /** Any other call: `request("GET", "/workspaces/acme/members")`. `pathOrUrl` is under /2.0, or a `next` address from Bitbucket. */
  request<T = unknown>(method: string, pathOrUrl: string, body?: unknown, options?: CallOptions): Promise<T>;
}

const enc = encodeURIComponent;

/** `path` with these parameters, each value URL-encoded (`%20` for a space, so `q` reads right); empty ones left out. */
function withParams(path: string, params: Record<string, string | number | undefined>): string {
  const qs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${enc(k)}=${enc(String(v))}`)
    .join("&");
  return qs ? `${path}${path.includes("?") ? "&" : "?"}${qs}` : path;
}

const maxOf = (n: number | undefined, fallback: number) => (n == null || !Number.isFinite(n) ? fallback : Math.max(1, Math.floor(n)));
const pagelenFor = (max: number, ceiling: number) => Math.min(ceiling, Math.max(MIN_PAGELEN, max));

/** `workspace/repo` as a path, each part encoded. */
function repoPath(fullName: string): string {
  const parts = (fullName ?? "").trim().split("/").filter(Boolean);
  if (parts.length !== 2) throw invalid(`Not a repository's full name (workspace/repo): "${fullName}".`);
  return parts.map(enc).join("/");
}

const isAbort = (err: unknown, signal?: AbortSignal) => Boolean(signal?.aborted) || (err instanceof HttpError && err.kind === "aborted");

/** The same names once each, in their first order, ignoring case. */
function distinct(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw?.trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}

export function createBitbucketClient(options: BitbucketClientOptions): BitbucketClient {
  const email = options.email?.trim() ?? "";
  const token = options.token?.trim() ?? "";
  const missing = [!email && "email", !token && "token"].filter((x): x is string => Boolean(x));
  const authorization = missing.length ? "" : basicAuth(email, token);
  const fetchImpl = options.fetch ?? defaultFetch();
  const baseUrl = (options.baseUrl ?? BITBUCKET_API_URL).replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? 15_000;
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  const baseDelayMs = options.baseDelayMs ?? 1_000;
  const repoCacheMs = Math.max(0, options.repoCacheMs ?? 30 * 60_000);

  let me: BitbucketUser | undefined;
  const repoCache = new Map<string, { at: number; limit: number; repos: string[] }>();

  /** A path under /2.0, or a full address on Bitbucket's API host (a `next` link); never another host. */
  const urlFor = (pathOrUrl: string): string => {
    for (const base of [baseUrl, BITBUCKET_API_URL]) if (pathOrUrl === base || pathOrUrl.startsWith(`${base}/`) || pathOrUrl.startsWith(`${base}?`)) return pathOrUrl;
    if (/^[a-z][a-z0-9+.-]*:/i.test(pathOrUrl)) throw invalid(`Bitbucket gave a page address on another host (${pathOrUrl}); not following it with the credentials.`);
    return `${baseUrl}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
  };

  async function call<T>(method: string, pathOrUrl: string, body?: unknown, o: CallOptions = {}): Promise<T> {
    if (missing.length) {
      throw new BitbucketAuthError(`No Bitbucket credentials: ${missing.join(" and ")} ${missing.length === 1 ? "is" : "are"} missing. Pass email and token (an API token with Bitbucket scopes).`);
    }
    const url = urlFor(pathOrUrl);
    const headers: Record<string, string> = { Authorization: authorization, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    try {
      const r = await request(fetchImpl, url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }, {
        timeoutMs,
        attempts,
        baseDelayMs,
        signal: o.signal,
        label: `Bitbucket ${method} ${url.replace(/^[a-z]+:\/\/[^/]+/i, "").split("?")[0]}`,
        error: bitbucketError,
      });
      return r.json as T;
    } catch (err) {
      throw wrap(err);
    }
  }

  /** Every value from `first` on, following `next`, up to `max`. */
  async function collect<T>(first: string, max: number, signal?: AbortSignal): Promise<T[]> {
    const out: T[] = [];
    const seen = new Set<string>();
    let url: string | undefined = first;
    while (url && out.length < max && !seen.has(url)) {
      seen.add(url);
      const page: BitbucketPage<T> | undefined = await call<BitbucketPage<T> | undefined>("GET", url, undefined, { signal });
      if (Array.isArray(page?.values)) out.push(...page.values);
      url = typeof page?.next === "string" && page.next ? page.next : undefined;
    }
    return out.slice(0, max);
  }

  const user = async (o: CallOptions = {}): Promise<BitbucketUser> => {
    if (me) return me;
    const u = await call<BitbucketUser>("GET", "/user", undefined, o);
    me = u;
    return u;
  };

  const needWorkspace = (workspace: string, what: string): string => {
    const ws = workspace?.trim();
    if (!ws) throw invalid(`${what} needs a workspace (its slug, as in bitbucket.org/<workspace>).`);
    return ws;
  };

  const repositories = async (workspace: string, o: RepositoriesOptions = {}): Promise<BitbucketRepository[]> => {
    const ws = needWorkspace(workspace, "repositories");
    const max = maxOf(o.max, 100);
    const path = withParams(`/repositories/${enc(ws)}`, { role: o.role, q: o.q, sort: o.sort, pagelen: pagelenFor(max, MAX_PAGELEN) });
    return collect<BitbucketRepository>(path, max, o.signal);
  };

  const pullRequests = async (repoFullName: string, o: PullRequestsOptions = {}): Promise<BitbucketPullRequest[]> => {
    const max = maxOf(o.max, 100);
    const path = withParams(`/repositories/${repoPath(repoFullName)}/pullrequests`, { state: o.state, q: o.q, fields: o.fields, pagelen: pagelenFor(max, MAX_PR_PAGELEN) });
    return collect<BitbucketPullRequest>(path, max, o.signal);
  };

  /** A workspace's repositories for the review queue, kept `repoCacheMs`. */
  async function reviewRepos(workspace: string, limit: number, signal?: AbortSignal): Promise<string[]> {
    const key = workspace.toLowerCase();
    const hit = repoCache.get(key);
    if (hit && Date.now() - hit.at < repoCacheMs && hit.limit >= limit) return hit.repos.slice(0, limit);
    const list = await repositories(workspace, { role: "contributor", sort: "-updated_on", max: limit, signal });
    const repos = list.map((r) => r.full_name).filter((n): n is string => typeof n === "string" && n !== "");
    if (repoCacheMs > 0) repoCache.set(key, { at: Date.now(), limit, repos });
    return repos;
  }

  return {
    user,
    repositories,
    pullRequests,
    authoredPullRequests: async (workspace, o = {}) => {
      const ws = needWorkspace(workspace, "authoredPullRequests");
      const who = o.user?.trim() || (await user(o)).uuid;
      const max = maxOf(o.max, 100);
      const path = withParams(`/workspaces/${enc(ws)}/pullrequests/${enc(who)}`, { state: o.state ?? "OPEN", pagelen: pagelenFor(max, MAX_PR_PAGELEN) });
      return collect<BitbucketPullRequest>(path, max, o.signal);
    },
    reviewQueue: async (o) => {
      const { signal } = o;
      const given = distinct(o.repos ?? []);
      const workspaces = distinct(o.workspaces ?? []);
      if (!given.length && !workspaces.length) throw invalid("reviewQueue needs repos (workspace/repo) or workspaces.");
      const self = await user({ signal });
      if (!self.uuid) throw invalid("Bitbucket's /user answer had no uuid to look for in reviewers.");
      const errors: ReviewQueue["errors"] = [];

      let repos = given;
      if (!repos.length) {
        const limit = maxOf(o.repoLimit, 30);
        const lists = await Promise.all(
          workspaces.map(async (ws) => {
            try {
              return { repos: await reviewRepos(ws, limit, signal) };
            } catch (err) {
              if (isAbort(err, signal)) throw err;
              return { repos: [], error: { repo: ws, message: (err as Error).message } };
            }
          }),
        );
        for (const l of lists) if (l.error) errors.push(l.error);
        repos = distinct(lists.flatMap((l) => l.repos));
      }

      const q = `reviewers.uuid="${self.uuid}"`;
      const found: BitbucketPullRequest[][] = repos.map(() => []);
      const failed: (string | undefined)[] = repos.map(() => undefined);
      await eachLimited(repos, maxOf(o.concurrency, 6), async (repo, i) => {
        try {
          found[i] = await pullRequests(repo, { state: "OPEN", q, fields: REVIEW_FIELDS, signal });
        } catch (err) {
          if (isAbort(err, signal)) throw err;
          failed[i] = (err as Error).message;
        }
      });
      repos.forEach((repo, i) => {
        if (failed[i] !== undefined) errors.push({ repo, message: failed[i]! });
      });

      // Most recently updated first (Bitbucket's timestamps are all UTC, so they sort as text); a stable
      // sort keeps the repositories' order for ties.
      const all = found.flat().sort((a, b) => {
        const x = a.updated_on ?? "";
        const y = b.updated_on ?? "";
        return x < y ? 1 : x > y ? -1 : 0;
      });
      return { pullRequests: all, waiting: all.filter((pr) => waitingOn(pr, self)), repos, errors };
    },
    request: <T = unknown>(method: string, pathOrUrl: string, body?: unknown, o?: CallOptions) => call<T>(method.toUpperCase(), pathOrUrl, body, o),
  };
}
