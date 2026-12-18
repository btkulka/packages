// CivitaiError: an http-kit HttpError with a code saying what went wrong in Civitai's terms.

import { HttpError, type HttpErrorInit } from "@btkulka/http-kit";

/**
 * - "auth": Civitai refused the token (401/403 on an API call);
 * - "needs-auth": a download wants a signed-in user and no token was given;
 * - "key-refused": a download refused the token given (expired, or early access);
 * - "not-downloadable": the version is usable on Civitai's site only (`usageControl`);
 * - "no-file": the version lists no file (or none matching the filter);
 * - "hash-mismatch": the file arrived but its SHA256 isn't the one Civitai lists (the partial file is deleted);
 * - "exists-different": a different file with that name is already in the folder;
 * - "not-found": 404;
 * - "rate-limited": 429 after the retries;
 * - "http": any other status; "timeout", "network", "aborted": no usable answer.
 */
export type CivitaiErrorCode =
  | "auth"
  | "needs-auth"
  | "key-refused"
  | "not-downloadable"
  | "no-file"
  | "hash-mismatch"
  | "exists-different"
  | "not-found"
  | "rate-limited"
  | "http"
  | "timeout"
  | "network"
  | "aborted";

export class CivitaiError extends HttpError {
  readonly code: CivitaiErrorCode;
  constructor(code: CivitaiErrorCode, message: string, init: HttpErrorInit = {}) {
    super(message, init);
    this.name = "CivitaiError";
    this.code = code;
  }
}

export function isCivitaiError(err: unknown, code?: CivitaiErrorCode): err is CivitaiError {
  return err instanceof CivitaiError && (code === undefined || err.code === code);
}

/** The code for an HTTP status from an API call. */
export function codeForStatus(status: number): CivitaiErrorCode {
  if (status === 401 || status === 403) return "auth";
  if (status === 404) return "not-found";
  if (status === 429) return "rate-limited";
  return "http";
}

/** Any error as a CivitaiError (an http-kit HttpError keeps its status, body and kind). */
export function toCivitaiError(err: unknown): CivitaiError {
  if (err instanceof CivitaiError) return err;
  if (err instanceof HttpError) {
    const code: CivitaiErrorCode = err.kind === "http" ? codeForStatus(err.status) : err.kind;
    return new CivitaiError(code, err.message, { status: err.status, body: err.body, url: err.url, retryAfterMs: err.retryAfterMs, kind: err.kind, cause: err.cause });
  }
  return new CivitaiError("network", err instanceof Error ? err.message : String(err), { kind: "network", cause: err });
}
