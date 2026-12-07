// Jira Cloud's REST API v3 as Ben's apps call it: a site, the Atlassian account email and an API token
// in (Basic auth), and the calls they make. Built on @btkulka/http-kit: a per-attempt timeout, the
// caller's AbortSignal, a 429 that waits out Retry-After, a 5xx or a dropped connection that backs
// off, an abort or another 4xx never retried. Browser-safe: no node:*.
//
// Where the calls go: an unscoped API token works on the site (`https://<site>/rest/api/3/…`); a
// scoped one only through the gateway (`https://api.atlassian.com/ex/jira/<cloudId>/rest/api/3/…`),
// and on the site it gets a 401 or, worse, a search that quietly finds nothing. So "auto" first asks
// the site who it is (`GET /myself`, which a scoped token can't pass), and on a 401 looks up the
// site's cloudId and goes through the gateway; the answer is kept for the client's life.

import { abortedError, basicAuth, defaultFetch, request, type FetchLike } from "@btkulka/http-kit";
import { missingJiraFields } from "./credential.js";
import { invalid, JiraAuthError, JiraError, jiraError, unauthorized, wrap } from "./errors.js";
import { JIRA_GATEWAY_URL, jiraCloudId, jiraSiteHost } from "./site.js";
import type { JiraIssue, JiraSearchPage, JiraUser } from "./types.js";

/**
 * - "auto": the site first, checked once with `GET /myself`; on a 401 the cloudId is looked up and every
 *   call goes through the gateway. Which one worked is remembered.
 * - "site": always the site (an unscoped token).
 * - "gateway": always api.atlassian.com (a scoped token); the cloudId is looked up unless given.
 */
export type JiraRoute = "auto" | "site" | "gateway";

export interface JiraClientOptions {
  /** The site's host (`your-site.atlassian.net`); a pasted address is cut down to its host. Empty: every call throws JiraAuthError without a request. */
  site: string | null | undefined;
  /** The Atlassian account's email: the Basic-auth user. */
  email: string | null | undefined;
  /** An API token from id.atlassian.com, scoped or not: the Basic-auth password. */
  token: string | null | undefined;
  /** Defaults to the global fetch. `(url, init) => Promise<{ ok, status, headers?, text() }>` is enough. */
  fetch?: FetchLike;
  /** Per attempt. Default 15 000. */
  timeoutMs?: number;
  /** Attempts in all for a 429, a 5xx, a timeout or a dropped connection. Default 3. */
  attempts?: number;
  /** The first backoff wait, doubled each retry; a 429's Retry-After replaces it. Default 1 000. */
  baseDelayMs?: number;
  /** "auto" (default): the site first; on a 401 look up the cloudId and go through the gateway, and remember which worked. */
  route?: JiraRoute;
  /** The site's cloudId, when the app already knows it: the gateway then needs no lookup. */
  cloudId?: string | null;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface SearchOptions extends CallOptions {
  /** Field names to send back (`["summary", "status", "assignee"]`, or `["*navigable"]`). None: each issue is only its id. */
  fields?: string[];
  /** Issues per page. Jira's default is 50; it may send fewer when many fields are asked for. */
  maxResults?: number;
  /** The `nextPageToken` from the page before. */
  nextPageToken?: string;
}

export interface JiraClient {
  /** The site's host every call names (`""` when none was given). */
  readonly site: string;
  /** Where calls go now: "site" or "gateway"; undefined while "auto" hasn't found out yet. */
  readonly route: "site" | "gateway" | undefined;
  /** `GET /myself`: who the email and token sign in as. The cheap check that they work. */
  myself(options?: CallOptions): Promise<JiraUser>;
  /**
   * `POST /search/approximate-count`: about how many issues the JQL matches (recent changes may lag a
   * little). The JQL must be bounded, `assignee = currentUser() AND statusCategory != Done` say.
   */
  count(jql: string, options?: CallOptions): Promise<number>;
  /** `POST /search/jql`: one page of issues, paged by token; no total (that's `count`). */
  search(jql: string, options?: SearchOptions): Promise<JiraSearchPage>;
  /** Any other call: `request("GET", "/project/search")`, `request("POST", "/issue", body)`. `path` is under /rest/api/3. */
  request<T = unknown>(method: string, path: string, body?: unknown, options?: CallOptions): Promise<T>;
}

/** What "auto"'s check found: the route, and who the site said you are when it was the site. */
interface Probe {
  route: "site" | "gateway";
  me?: JiraUser;
}

/** Waits for `p`, unless the caller's signal fires first (then rejects with an abort; `p` carries on for any other waiter). */
function abortable<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(abortedError("The Jira call was aborted", signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortedError("The Jira call was aborted", signal));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

export function createJiraClient(options: JiraClientOptions): JiraClient {
  const site = jiraSiteHost(options.site);
  const email = options.email?.trim() ?? "";
  const token = options.token?.trim() ?? "";
  const missing = missingJiraFields({ site, email, token });
  const fetchImpl = options.fetch ?? defaultFetch();
  const timeoutMs = options.timeoutMs ?? 15_000;
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  const baseDelayMs = options.baseDelayMs ?? 1_000;
  const mode: JiraRoute = options.route ?? "auto";
  const siteBase = `https://${site}/rest/api/3`;
  const authorization = missing.length ? "" : basicAuth(email, token);

  let cloudId = options.cloudId?.trim() || undefined;
  let lookup: Promise<string> | undefined;
  let known: "site" | "gateway" | undefined = mode === "auto" ? undefined : mode;
  let probe: Promise<Probe> | undefined;

  /** The gateway's base for this site, looking the cloudId up once (one lookup shared by every waiting call). */
  async function gatewayBase(signal?: AbortSignal): Promise<string> {
    if (!cloudId) {
      lookup ??= jiraCloudId(site, { fetch: fetchImpl, timeoutMs, attempts, baseDelayMs }).finally(() => {
        lookup = undefined;
      });
      cloudId = await abortable(lookup, signal);
    }
    return `${JIRA_GATEWAY_URL}/ex/jira/${encodeURIComponent(cloudId)}/rest/api/3`;
  }

  /** One call on one base, with http-kit's timeout and retries and Jira's errors. */
  async function attempt<T>(base: string, method: string, path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const url = `${base}${path}`;
    const headers: Record<string, string> = { Authorization: authorization, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const r = await request(fetchImpl, url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }, {
      timeoutMs,
      attempts,
      baseDelayMs,
      signal,
      label: `Jira ${method} ${path.split("?")[0]}`,
      error: jiraError,
    });
    return r.json as T;
  }

  /**
   * "auto"'s check, once for every call waiting on it: the site's /myself, then the gateway on a 401.
   * Its own request doesn't take a caller's signal (other calls may be waiting on it); its timeout bounds it.
   */
  function probeRoute(): Promise<Probe> {
    probe ??= (async (): Promise<Probe> => {
      try {
        const me = await attempt<JiraUser>(siteBase, "GET", "/myself", undefined);
        known = "site";
        return { route: "site", me };
      } catch (err) {
        if (!unauthorized(err)) throw err;
        try {
          await gatewayBase();
        } catch {
          throw err; // no cloudId to go by: the site's 401 is the answer
        }
        known = "gateway"; // until the gateway refuses the token too
        return { route: "gateway" };
      }
    })().finally(() => {
      probe = undefined;
    });
    return probe;
  }

  function refuseWithoutCredentials(): void {
    if (missing.length) {
      throw new JiraAuthError(`No Jira credentials: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing. Pass site, email and token.`);
    }
  }

  async function call<T>(method: string, path: string, body?: unknown, o: CallOptions = {}): Promise<T> {
    refuseWithoutCredentials();
    const rel = path.startsWith("/") ? path : `/${path}`;
    try {
      if (o.signal?.aborted) throw abortedError(`Jira ${method} ${rel.split("?")[0]} was aborted`, o.signal);
      const route = known ?? (await abortable(probeRoute(), o.signal)).route;
      const base = route === "site" ? siteBase : await gatewayBase(o.signal);
      try {
        return await attempt<T>(base, method, rel, body, o.signal);
      } catch (err) {
        // Refused on the gateway as well: the token is wrong, not scoped. Check again next time.
        if (mode === "auto" && route === "gateway" && unauthorized(err)) known = undefined;
        throw err;
      }
    } catch (err) {
      throw wrap(err);
    }
  }

  const needJql = (jql: string, what: string) => {
    if (!jql?.trim()) throw invalid(`${what} needs a JQL query, and a bounded one: assignee = currentUser(), say.`);
  };

  return {
    site,
    get route() {
      return known;
    },
    myself: async (o = {}) => {
      if (!known && !missing.length && !o.signal?.aborted) {
        // The check is a /myself on the site: when it passes, it is the answer.
        let p: Probe;
        try {
          p = await abortable(probeRoute(), o.signal);
        } catch (err) {
          throw wrap(err);
        }
        if (p.me) return p.me;
      }
      return call<JiraUser>("GET", "/myself", undefined, o);
    },
    count: async (jql, o = {}) => {
      needJql(jql, "count");
      const r = await call<{ count?: unknown } | undefined>("POST", "/search/approximate-count", { jql }, o);
      if (typeof r?.count !== "number") throw new JiraError("Jira's approximate-count answer had no count.", { status: 200, body: r });
      return r.count;
    },
    search: async (jql, o = {}) => {
      needJql(jql, "search");
      const body = {
        jql,
        nextPageToken: o.nextPageToken || undefined,
        maxResults: o.maxResults == null ? undefined : Math.max(1, Math.floor(o.maxResults)),
        fields: o.fields?.length ? o.fields : undefined,
      };
      const r = await call<{ issues?: unknown; nextPageToken?: unknown; isLast?: unknown } | undefined>("POST", "/search/jql", body, o);
      const issues = Array.isArray(r?.issues) ? (r.issues as JiraIssue[]) : [];
      const next = typeof r?.nextPageToken === "string" && r.nextPageToken ? r.nextPageToken : undefined;
      const isLast = typeof r?.isLast === "boolean" ? r.isLast : !next;
      return next ? { issues, nextPageToken: next, isLast } : { issues, isLast };
    },
    request: <T = unknown>(method: string, path: string, body?: unknown, o?: CallOptions) => call<T>(method.toUpperCase(), path, body, o),
  };
}
