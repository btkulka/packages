// GitHubError: every failed call, with GitHub's own message, its documentation link, whether it was a rate
// limit (and when to come back), and the SSO address when an org wants the token authorized.

import { HttpError, retryAfterSeconds, type HttpErrorInit, type SendResult } from "@btkulka/http-kit";

/** One entry of a 422's `errors`: which field of which resource, and what was wrong with it. */
export interface GitHubErrorDetail {
  resource?: string;
  field?: string;
  code?: string;
  message?: string;
}

export interface GitHubErrorInit extends HttpErrorInit {
  /** What GitHub said (`message`), without this package's "GitHub <status>: " in front. */
  githubMessage?: string | null;
  /** GitHub's page about the call (`documentation_url`). */
  documentationUrl?: string;
  /** A primary or secondary rate limit: 429, or 403 with no requests left or a Retry-After. */
  rateLimited?: boolean;
  /** A 422's `errors`. */
  errors?: GitHubErrorDetail[];
  /** The address that authorizes the token for an org with SAML SSO (from `X-GitHub-SSO: required; url=…`). It expires after an hour. */
  ssoUrl?: string;
}

/**
 * Any failed GitHub call. `status` is the HTTP status (0 when no answer came: a timeout, a dropped
 * connection, an abort, or no token). The message is `GitHub <status>: <what GitHub said>`.
 */
export class GitHubError extends HttpError {
  readonly githubMessage: string | null;
  readonly documentationUrl: string | undefined;
  /**
   * GitHub's rate limit, primary (no requests left until `x-ratelimit-reset`) or secondary (too fast, or
   * search's 30 a minute). Never retried here: `retryAfterMs` says how long to wait, when GitHub said.
   */
  readonly rateLimited: boolean;
  readonly errors: GitHubErrorDetail[];
  readonly ssoUrl: string | undefined;
  constructor(message: string, init: GitHubErrorInit = {}) {
    super(message, init);
    this.name = "GitHubError";
    this.githubMessage = init.githubMessage ?? null;
    this.documentationUrl = init.documentationUrl;
    this.rateLimited = init.rateLimited ?? false;
    this.errors = init.errors ?? [];
    this.ssoUrl = init.ssoUrl;
  }
}

/**
 * No token, GitHub refused it (401), the token can't read notifications (a fine-grained token, or a classic
 * one without the notifications or repo scope), or an org with SAML SSO wants it authorized. Never retried.
 */
export class GitHubAuthError extends GitHubError {
  constructor(message: string, init: GitHubErrorInit = {}) {
    super(message, init);
    this.name = "GitHubAuthError";
  }
}

/** True for a GitHubError, and with the HTTP status when one is given: `isGitHubError(err, 404)`. */
export function isGitHubError(err: unknown, status?: number): err is GitHubError {
  return err instanceof GitHubError && (status === undefined || err.status === status);
}

/** A request this package refuses before sending it. */
export function invalid(message: string): GitHubError {
  return new GitHubError(message);
}

const header = (r: SendResult, name: string) => r.res.headers?.get?.(name) ?? null;

/** The address in `X-GitHub-SSO: required; url=<address>`. */
export function ssoUrlOf(value: string | null): string | undefined {
  const m = value && /^\s*required\s*;\s*url=(\S+)/i.exec(value);
  return m ? m[1] : undefined;
}

/** The org ids in `X-GitHub-SSO: partial-results; organizations=21955855,20582480`: orgs whose results were left out. */
export function ssoPartialOf(value: string | null): number[] | undefined {
  const m = value && /partial-results\s*;\s*organizations=([\d,\s]+)/i.exec(value);
  if (!m) return undefined;
  const ids = m[1]!.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
  return ids.length ? ids : undefined;
}

/**
 * GitHub's error body is `{ message, documentation_url, errors? }`. `path` is the API path called, so a 403 on
 * /notifications can say a classic token is needed.
 */
export function githubError(r: SendResult, url: string, path: string, now = Date.now()): GitHubError {
  const body = r.json && typeof r.json === "object" ? (r.json as { message?: unknown; documentation_url?: unknown; errors?: unknown }) : undefined;
  const status = r.res.status;
  const githubMessage = typeof body?.message === "string" && body.message ? body.message : null;
  const said = githubMessage ?? (r.text.slice(0, 200) || r.res.statusText || `HTTP ${status}`);
  const after = retryAfterSeconds(r.res);
  const remaining = header(r, "x-ratelimit-remaining");
  const reset = Number(header(r, "x-ratelimit-reset"));
  const rateLimited = status === 429 || (status === 403 && (remaining === "0" || after != null || /rate limit/i.test(githubMessage ?? "")));
  let retryAfterMs: number | undefined;
  if (after != null) retryAfterMs = after * 1000;
  else if (rateLimited && remaining === "0" && Number.isFinite(reset) && reset > 0) retryAfterMs = Math.max(0, reset * 1000 - now);
  const ssoUrl = ssoUrlOf(header(r, "x-github-sso"));
  const init: GitHubErrorInit = {
    status,
    githubMessage,
    documentationUrl: typeof body?.documentation_url === "string" ? body.documentation_url : undefined,
    rateLimited,
    errors: Array.isArray(body?.errors) ? (body.errors.filter((e) => e && typeof e === "object") as GitHubErrorDetail[]) : undefined,
    ssoUrl,
    body: r.json ?? r.text,
    url,
    retryAfterMs,
  };
  if (status === 401) return new GitHubAuthError(`GitHub 401: ${said}`, init);
  if (status === 403 && !rateLimited) {
    if (ssoUrl || /SAML|SSO/.test(said)) return new GitHubAuthError(`GitHub 403: ${said}${ssoUrl ? ` Authorize the token for the org: ${ssoUrl}` : ""}`, init);
    if (path.startsWith("/notifications"))
      return new GitHubAuthError(
        `GitHub 403: notifications need a classic personal access token with the notifications (or repo) scope; a fine-grained token can search but can't read notifications. GitHub said: ${said}`,
        init,
      );
  }
  return new GitHubError(`GitHub ${status}: ${said}`, init);
}

/** A failure that got no answer (http-kit's timeout, network or aborted) as a GitHubError of the same kind. */
export function wrap(err: unknown): GitHubError {
  if (err instanceof GitHubError) return err;
  if (err instanceof HttpError) return new GitHubError(err.message, { kind: err.kind, status: err.status, url: err.url, body: err.body, cause: err });
  return new GitHubError(err instanceof Error ? err.message : String(err), { kind: "network", cause: err });
}
