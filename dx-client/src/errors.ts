// DxError: every failed call, with DX's error code (`invalid_auth`, `not_authorized`, `invalid_arguments`…).
// DX says no in the body (`{ "ok": false, "error": "…" }`), sometimes with a 200, so the body decides.

import { HttpError, retryAfterSeconds, type HttpErrorInit, type SendResult } from "@btkulka/http-kit";

/**
 * DX's error codes, plus this package's: `missing_token` (no token was given), `timeout`, `network`, `aborted`
 * (no answer came). `not_authorized` is a token without the method's scope (`snapshots:read` for teams and snapshots).
 */
export type DxErrorCode =
  | "not_authed"
  | "invalid_auth"
  | "not_authorized"
  | "missing_scope"
  | "invalid_arguments"
  | "not_found"
  | "email_parameter_malformed"
  | "no_users_found"
  | "team_not_found"
  | "missing_token"
  | "timeout"
  | "network"
  | "aborted"
  | (string & {});

export interface DxErrorInit extends HttpErrorInit {
  code?: DxErrorCode | null;
  /** DX's `error_details`, as it sent them: which argument was wrong, for `invalid_arguments`. */
  details?: unknown;
}

/**
 * Any failed DX call. `status` is the HTTP status (it can be 200 when DX answered `ok: false`; 0 when no answer
 * came or there was no token), `code` DX's error code or this package's.
 */
export class DxError extends HttpError {
  readonly code: DxErrorCode | null;
  readonly details: unknown;
  constructor(message: string, init: DxErrorInit = {}) {
    super(message, init);
    this.name = "DxError";
    this.code = init.code ?? null;
    this.details = init.details;
  }
}

/** No token, or DX refused it (401, `not_authed`, `invalid_auth`, an expired or revoked token). Never retried. */
export class DxAuthError extends DxError {
  constructor(message: string, init: DxErrorInit = {}) {
    super(message, init);
    this.name = "DxAuthError";
  }
}

/** True for a DxError, and with DX's error `code` when one is given: `isDxError(err, "not_found")`. */
export function isDxError(err: unknown, code?: DxErrorCode): err is DxError {
  return err instanceof DxError && (code === undefined || err.code === code);
}

/** A request this package refuses before sending it. */
export function invalid(message: string): DxError {
  return new DxError(message, { code: "invalid_arguments" });
}

const AUTH_CODES = new Set(["not_authed", "invalid_auth", "token_expired", "token_revoked", "account_inactive", "missing_token"]);

/** What a code means, in words, for the message. */
const WORDS: Record<string, string> = {
  not_authed: "no token reached DX",
  invalid_auth: "DX didn't accept the token (wrong, expired or revoked)",
  not_authorized: "the token can't call this method; it needs the method's scope (snapshots:read for teams and snapshots)",
  missing_scope: "the token is missing the method's scope",
  not_found: "DX has no such thing for this account (or the snapshot isn't completed, or was deleted)",
  invalid_arguments: "an argument is missing or wrong",
};

const detailText = (d: unknown): string => {
  if (d == null || d === "") return "";
  const s = typeof d === "string" ? d : JSON.stringify(d);
  return s.length > 300 ? `${s.slice(0, 300)}…` : s;
};

/**
 * DX's error body is `{ ok: false, error, error_details? }`, with a 4xx or, for some methods, a 200.
 * The message is `DX <method> failed (<status> <code>): <what it means>`.
 */
export function dxError(r: SendResult, url: string, method: string): DxError {
  const body = r.json && typeof r.json === "object" ? (r.json as { error?: unknown; error_details?: unknown; message?: unknown }) : undefined;
  const status = r.res.status;
  const code: DxErrorCode | null = typeof body?.error === "string" && body.error ? body.error : status === 401 ? "not_authed" : null;
  const details = body?.error_details;
  let said = [code ? WORDS[code] : undefined, detailText(details)].filter(Boolean).join(": ");
  if (!said && typeof body?.message === "string") said = body.message;
  if (!said && !code) said = r.text.slice(0, 200) || r.res.statusText || `HTTP ${status}`;
  const after = retryAfterSeconds(r.res);
  const init: DxErrorInit = { status, code, details, body: r.json ?? r.text, url, retryAfterMs: after == null ? undefined : after * 1000 };
  const message = `DX ${method} failed (${status}${code ? ` ${code}` : ""})${said ? `: ${said}` : ""}`;
  return status === 401 || (code !== null && AUTH_CODES.has(code)) ? new DxAuthError(message, init) : new DxError(message, init);
}

/** A failure that got no answer (http-kit's timeout, network or aborted) as a DxError of the same kind. */
export function wrap(err: unknown): DxError {
  if (err instanceof DxError) return err;
  if (err instanceof HttpError)
    return new DxError(err.message, { kind: err.kind, status: err.status, url: err.url, body: err.body, cause: err, code: err.kind === "http" ? null : err.kind });
  return new DxError(err instanceof Error ? err.message : String(err), { kind: "network", code: "network", cause: err });
}
