// SpotifyUserError: every failed call, with Spotify's own words. SpotifyAuthError: the person has to sign in
// (again): no token, a refresh token Spotify refused (invalid_grant), or a 401 that a fresh token didn't cure.

import { HttpError, retryAfterSeconds, type HttpErrorInit, type SendResult } from "@btkulka/http-kit";

export interface SpotifyUserErrorInit extends HttpErrorInit {
  /** What Spotify said, without this package's "Spotify <status>: " in front. */
  spotifyMessage?: string | null;
  /** The token endpoint's `error` ("invalid_grant", "invalid_client"), or a 429's `reason` ("QUOTA_EXCEEDED"). */
  reason?: string | null;
}

/**
 * Any failed Spotify call. `status` is the HTTP status (0 when no answer came: a timeout, a dropped
 * connection, an abort). The message is `Spotify <status>: <what Spotify said>`.
 */
export class SpotifyUserError extends HttpError {
  readonly spotifyMessage: string | null;
  readonly reason: string | null;
  constructor(message: string, init: SpotifyUserErrorInit = {}) {
    super(message, init);
    this.name = "SpotifyUserError";
    this.spotifyMessage = init.spotifyMessage ?? null;
    this.reason = init.reason ?? null;
  }
}

/** Signing in (again) is the only fix: nothing stored, invalid_grant on refresh, or a 401 after a refresh. Never retried. */
export class SpotifyAuthError extends SpotifyUserError {
  constructor(message: string, init: SpotifyUserErrorInit = {}) {
    super(message, init);
    this.name = "SpotifyAuthError";
  }
}

/** True for a SpotifyUserError, and with the status when one is given: `isSpotifyUserError(err, 404)`. */
export function isSpotifyUserError(err: unknown, status?: number): err is SpotifyUserError {
  return err instanceof SpotifyUserError && (status === undefined || err.status === status);
}

/** True when the fix is signing in again. */
export function needsSignIn(err: unknown): err is SpotifyAuthError {
  return err instanceof SpotifyAuthError;
}

/**
 * Spotify's two error shapes: the token endpoint's `{ error: "invalid_grant", error_description }` and the
 * Web API's `{ error: { status, message, reason? } }`.
 */
export function spotifyError(r: SendResult, url: string, label = "Spotify"): SpotifyUserError {
  const status = r.res.status;
  const j = r.json && typeof r.json === "object" ? (r.json as Record<string, unknown>) : undefined;
  let said: string | null = null;
  let reason: string | null = null;
  const err = j?.error;
  if (typeof err === "string") {
    reason = err;
    said = typeof j?.error_description === "string" && j.error_description ? `${err}: ${j.error_description}` : err;
  } else if (err && typeof err === "object") {
    const e = err as { message?: unknown; reason?: unknown };
    if (typeof e.message === "string" && e.message) said = e.message;
    if (typeof e.reason === "string" && e.reason) reason = e.reason;
  } else if (typeof j?.reason === "string") {
    reason = j.reason;
  }
  if (!said && typeof j?.message === "string" && j.message) said = j.message;
  const text = said ?? (r.text.slice(0, 200) || r.res.statusText || `HTTP ${status}`);
  const after = retryAfterSeconds(r.res);
  const init: SpotifyUserErrorInit = {
    status,
    spotifyMessage: said,
    reason,
    body: r.json ?? r.text,
    url,
    retryAfterMs: after == null ? undefined : after * 1000,
  };
  if (reason === "invalid_grant") return new SpotifyAuthError(`${label} ${status}: ${text}. Sign in to Spotify again.`, init);
  return new SpotifyUserError(`${label} ${status}: ${text}`, init);
}

/** A failure that got no answer (http-kit's timeout, network or aborted) as a SpotifyUserError of the same kind. */
export function wrap(err: unknown): SpotifyUserError {
  if (err instanceof SpotifyUserError) return err;
  if (err instanceof HttpError) return new SpotifyUserError(err.message, { kind: err.kind, status: err.status, url: err.url, body: err.body, retryAfterMs: err.retryAfterMs, cause: err });
  return new SpotifyUserError(err instanceof Error ? err.message : String(err), { kind: "network", cause: err });
}
