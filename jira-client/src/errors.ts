// JiraError: every failed call, with the HTTP status and Jira's own errorMessages and field errors,
// so an app can show what Jira said without reading the body.

import { HttpError, retryAfterSeconds, type HttpErrorInit, type SendResult } from "@btkulka/http-kit";

export interface JiraErrorInit extends HttpErrorInit {
  /** Jira's `errorMessages`. */
  errorMessages?: string[];
  /** Jira's `errors`: a field's name and what's wrong with it. */
  errors?: Record<string, string>;
}

/**
 * Any failed Jira call. `status` is the HTTP status (0 when no answer came: a timeout, a dropped
 * connection, an abort, or missing credentials). The message is `Jira <status>: <what Jira said>`.
 */
export class JiraError extends HttpError {
  /** Jira's `errorMessages`, as it sent them ([] when it sent none). */
  readonly errorMessages: string[];
  /** Jira's `errors`, field → message ({} when it sent none). */
  readonly errors: Record<string, string>;
  constructor(message: string, init: JiraErrorInit = {}) {
    super(message, init);
    this.name = "JiraError";
    this.errorMessages = init.errorMessages ?? [];
    this.errors = init.errors ?? {};
  }
}

/** No credentials (status 0, no request made), or Jira refused them (401) or the account may not (403). Never retried. */
export class JiraAuthError extends JiraError {
  constructor(message: string, init: JiraErrorInit = {}) {
    super(message, init);
    this.name = "JiraAuthError";
  }
}

/** True for a JiraError, and with that HTTP `status` when one is given: `isJiraError(err, 404)`. */
export function isJiraError(err: unknown, status?: number): err is JiraError {
  return err instanceof JiraError && (status === undefined || err.status === status);
}

/** A request this package refuses before sending it. */
export function invalid(message: string): JiraError {
  return new JiraError(message);
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Words for a status when Jira's body says nothing. */
const FALLBACK: Record<number, string> = {
  401: "the email and API token weren't accepted",
  403: "the account isn't allowed to do that",
  404: "not found",
  429: "too many requests",
};

/**
 * Jira's error body is `{ errorMessages: string[], errors: { field: message } }`; the API gateway's is
 * `{ code, message }`; a refused sign-in on the site can be plain text.
 */
export function jiraError(r: SendResult, url: string): JiraError {
  const body = isObj(r.json) ? r.json : undefined;
  const status = r.res.status;
  const errorMessages = Array.isArray(body?.errorMessages) ? body.errorMessages.filter((m): m is string => typeof m === "string" && m !== "") : [];
  const errors: Record<string, string> = {};
  if (isObj(body?.errors)) for (const [k, v] of Object.entries(body.errors)) if (typeof v === "string") errors[k] = v;
  const parts = [...errorMessages, ...Object.entries(errors).map(([k, v]) => `${k}: ${v}`)];
  const said =
    parts.join("; ") ||
    (typeof body?.message === "string" && body.message) ||
    r.text.trim().slice(0, 200) ||
    r.res.statusText ||
    FALLBACK[status] ||
    `HTTP ${status}`;
  const after = retryAfterSeconds(r.res);
  const init: JiraErrorInit = {
    status,
    errorMessages,
    errors,
    body: r.json ?? r.text,
    url,
    retryAfterMs: after == null ? undefined : after * 1000,
  };
  const message = `Jira ${status}: ${said}`;
  return status === 401 || status === 403 ? new JiraAuthError(message, init) : new JiraError(message, init);
}

/** A failure that got no answer (http-kit's timeout, network or aborted) as a JiraError of the same kind. */
export function wrap(err: unknown): JiraError {
  if (err instanceof JiraError) return err;
  if (err instanceof HttpError) return new JiraError(err.message, { kind: err.kind, status: err.status, url: err.url, body: err.body, cause: err });
  return new JiraError(err instanceof Error ? err.message : String(err), { kind: "network", cause: err });
}

/** True for Jira's 401: what a scoped token gets on the site address. */
export const unauthorized = (err: unknown): boolean => err instanceof JiraAuthError && err.status === 401;
