// BitbucketError: every failed call, with the HTTP status and Bitbucket's own message and detail.

import { HttpError, retryAfterSeconds, type HttpErrorInit, type SendResult } from "@btkulka/http-kit";

export interface BitbucketErrorInit extends HttpErrorInit {
  /** Bitbucket's `error.message`, without this package's "Bitbucket <status>: " in front. */
  bitbucketMessage?: string | null;
  /** Bitbucket's `error.detail`, when it sent one. */
  detail?: string;
}

/**
 * Any failed Bitbucket call. `status` is the HTTP status (0 when no answer came: a timeout, a dropped
 * connection, an abort, or missing credentials). The message is `Bitbucket <status>: <what Bitbucket said>`.
 */
export class BitbucketError extends HttpError {
  /** Bitbucket's `error.message`, or null when it sent none. */
  readonly bitbucketMessage: string | null;
  /** Bitbucket's `error.detail`: often the useful half of a 400 (what's wrong with a `q`, say). */
  readonly detail?: string;
  constructor(message: string, init: BitbucketErrorInit = {}) {
    super(message, init);
    this.name = "BitbucketError";
    this.bitbucketMessage = init.bitbucketMessage ?? null;
    if (init.detail !== undefined) this.detail = init.detail;
  }
}

/** No credentials (status 0, no request made), or Bitbucket refused them (401) or the token's scopes (403). Never retried. */
export class BitbucketAuthError extends BitbucketError {
  constructor(message: string, init: BitbucketErrorInit = {}) {
    super(message, init);
    this.name = "BitbucketAuthError";
  }
}

/** True for a BitbucketError, and with that HTTP `status` when one is given: `isBitbucketError(err, 404)`. */
export function isBitbucketError(err: unknown, status?: number): err is BitbucketError {
  return err instanceof BitbucketError && (status === undefined || err.status === status);
}

/** A request this package refuses before sending it. */
export function invalid(message: string): BitbucketError {
  return new BitbucketError(message);
}

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Words for a status when Bitbucket's body says nothing. */
const FALLBACK: Record<number, string> = {
  401: "the email and API token weren't accepted",
  403: "the token's scopes don't allow that",
  404: "not found",
  429: "too many requests",
};

/** Bitbucket's error body is `{ type: "error", error: { message, detail? } }`. */
export function bitbucketError(r: SendResult, url: string): BitbucketError {
  const error = isObj(r.json) && isObj(r.json.error) ? r.json.error : undefined;
  const status = r.res.status;
  const bitbucketMessage = typeof error?.message === "string" && error.message ? error.message : null;
  const detail = typeof error?.detail === "string" && error.detail ? error.detail : isObj(error?.detail) ? JSON.stringify(error.detail) : undefined;
  const said = bitbucketMessage
    ? `${bitbucketMessage}${detail ? ` (${detail.slice(0, 200)})` : ""}`
    : r.text.trim().slice(0, 200) || r.res.statusText || FALLBACK[status] || `HTTP ${status}`;
  const after = retryAfterSeconds(r.res);
  const init: BitbucketErrorInit = {
    status,
    bitbucketMessage,
    detail,
    body: r.json ?? r.text,
    url,
    retryAfterMs: after == null ? undefined : after * 1000,
  };
  const message = `Bitbucket ${status}: ${said}`;
  return status === 401 || status === 403 ? new BitbucketAuthError(message, init) : new BitbucketError(message, init);
}

/** A failure that got no answer (http-kit's timeout, network or aborted) as a BitbucketError of the same kind. */
export function wrap(err: unknown): BitbucketError {
  if (err instanceof BitbucketError) return err;
  if (err instanceof HttpError) return new BitbucketError(err.message, { kind: err.kind, status: err.status, url: err.url, body: err.body, cause: err });
  return new BitbucketError(err instanceof Error ? err.message : String(err), { kind: "network", cause: err });
}
