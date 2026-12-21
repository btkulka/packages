// Authorization Code with PKCE, the part that needs no server: a verifier and its S256 challenge, the
// authorize URL, the code exchange and the refresh. WebCrypto and fetch only, so a page can run it too.

import { defaultFetch, formEncode, request, type FetchLike } from "@btkulka/http-kit";
import { SpotifyAuthError, spotifyError, wrap } from "./errors.js";

export const SPOTIFY_AUTHORIZE_URL = "https://accounts.spotify.com/authorize";
export const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";

/**
 * Every scope the client's calls need. Ask for fewer when an app only reads; a call outside what was granted
 * answers 403 ("Insufficient client scope").
 */
export const SPOTIFY_USER_SCOPES = [
  "user-read-private",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-public",
  "playlist-modify-private",
  "user-library-read",
  "user-library-modify",
  "user-top-read",
  "user-read-recently-played",
  "user-follow-read",
] as const;

/** What a sign-in leaves: the access token, the refresh token that renews it, and when the access token stops (epoch ms). */
export interface SpotifyUserToken {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms. Spotify's access tokens last an hour. */
  expiresAt: number;
  /** The scopes granted, space-separated, as Spotify reported them. */
  scope: string;
  /** When the person signed in (epoch ms). Spotify's refresh tokens stop working 180 days after it, refreshing or not. */
  grantedAt?: number;
}

const VERIFIER_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";

function webCrypto(): Crypto {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (!c?.getRandomValues || !c.subtle) throw new Error("WebCrypto (globalThis.crypto) isn't available in this runtime; Node 20+ and every browser have it.");
  return c;
}

/** `length` characters (43–128, RFC 7636) from the unreserved set. */
export function randomVerifier(length = 64): string {
  const n = Math.min(128, Math.max(43, Math.floor(length)));
  const bytes = webCrypto().getRandomValues(new Uint8Array(n));
  let out = "";
  for (const b of bytes) out += VERIFIER_CHARS[b % VERIFIER_CHARS.length];
  return out;
}

/** base64url without padding. */
export function base64Url(bytes: Uint8Array): string {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const n = (a << 16) | (b << 8) | c;
    out += abc[(n >> 18) & 63]! + abc[(n >> 12) & 63]!;
    if (i + 1 < bytes.length) out += abc[(n >> 6) & 63]!;
    if (i + 2 < bytes.length) out += abc[n & 63]!;
  }
  return out;
}

/** The S256 challenge for a verifier: base64url(sha256(verifier)). */
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await webCrypto().subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

export interface AuthorizeOptions {
  clientId: string;
  /** Registered on the app's dashboard page exactly, except that a loopback address may use any port. */
  redirectUri: string;
  /** Default SPOTIFY_USER_SCOPES. */
  scopes?: readonly string[];
  /** Spotify asks again even when the person already agreed. Default false. */
  showDialog?: boolean;
}

/** What `authorize` gives: the URL to open, and the two things the callback is checked against and exchanged with. */
export interface Authorization {
  url: string;
  verifier: string;
  state: string;
  redirectUri: string;
}

/** A fresh verifier, its challenge, a state, and the authorize URL that carries them. */
export async function authorize(o: AuthorizeOptions): Promise<Authorization> {
  const clientId = o.clientId?.trim();
  if (!clientId) throw new SpotifyAuthError("A Spotify client ID is needed to sign in.");
  const verifier = randomVerifier();
  const state = randomVerifier(43);
  const url = authorizeUrl({ ...o, clientId, challenge: await challengeFor(verifier), state });
  return { url, verifier, state, redirectUri: o.redirectUri };
}

/** The authorize URL from parts (authorize() makes the parts). */
export function authorizeUrl(o: AuthorizeOptions & { challenge: string; state: string }): string {
  return `${SPOTIFY_AUTHORIZE_URL}?${formEncode({
    client_id: o.clientId,
    response_type: "code",
    redirect_uri: o.redirectUri,
    code_challenge_method: "S256",
    code_challenge: o.challenge,
    state: o.state,
    scope: (o.scopes ?? SPOTIFY_USER_SCOPES).join(" "),
    show_dialog: o.showDialog ? "true" : undefined,
  })}`;
}

/** What came back to the redirect URI: the code, or Spotify's error ("access_denied" when the person said no). */
export function readCallback(url: string, expectedState: string): { code: string } {
  const u = new URL(url, "http://127.0.0.1");
  const error = u.searchParams.get("error");
  if (error) throw new SpotifyAuthError(error === "access_denied" ? "Spotify sign-in was cancelled." : `Spotify sign-in failed: ${error}`, { reason: error });
  if (u.searchParams.get("state") !== expectedState) throw new SpotifyAuthError("Spotify's answer didn't carry this sign-in's state; start again.", { reason: "state_mismatch" });
  const code = u.searchParams.get("code");
  if (!code) throw new SpotifyAuthError("Spotify's answer had no code; start again.", { reason: "no_code" });
  return { code };
}

export interface TokenRequestOptions {
  fetch?: FetchLike;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** The clock, for tests. */
  now?: () => number;
}

interface TokenAnswer {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  scope?: unknown;
}

async function tokenRequest(fields: Record<string, string>, o: TokenRequestOptions): Promise<TokenAnswer> {
  try {
    const r = await request(
      o.fetch ?? defaultFetch(),
      SPOTIFY_TOKEN_URL,
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: formEncode(fields), signal: o.signal },
      { timeoutMs: o.timeoutMs ?? 15_000, label: "Spotify sign-in", attempts: 3, error: (res, url) => spotifyError(res, url, "Spotify sign-in") },
    );
    return (r.json ?? {}) as TokenAnswer;
  } catch (err) {
    throw wrap(err);
  }
}

function tokenFrom(j: TokenAnswer, previous: Partial<SpotifyUserToken>, now: number): SpotifyUserToken {
  if (typeof j.access_token !== "string" || !j.access_token) throw new SpotifyAuthError("Spotify answered without an access token; sign in again.");
  const refreshToken = typeof j.refresh_token === "string" && j.refresh_token ? j.refresh_token : previous.refreshToken;
  if (!refreshToken) throw new SpotifyAuthError("Spotify answered without a refresh token; sign in again.");
  const expiresIn = typeof j.expires_in === "number" && j.expires_in > 0 ? j.expires_in : 3600;
  return {
    accessToken: j.access_token,
    refreshToken,
    expiresAt: now + expiresIn * 1000,
    scope: typeof j.scope === "string" ? j.scope : previous.scope ?? "",
    grantedAt: previous.grantedAt ?? now,
  };
}

/** The code from the callback for a token. `redirectUri` must be the one the authorize URL carried. */
export async function exchangeCode(
  o: TokenRequestOptions & { clientId: string; code: string; verifier: string; redirectUri: string },
): Promise<SpotifyUserToken> {
  const now = (o.now ?? Date.now)();
  const j = await tokenRequest(
    { grant_type: "authorization_code", code: o.code, redirect_uri: o.redirectUri, client_id: o.clientId.trim(), code_verifier: o.verifier },
    o,
  );
  return tokenFrom(j, { grantedAt: now }, now);
}

/**
 * A new access token from the refresh token. Spotify may send a new refresh token (the old one then stops
 * working) or none (keep the old one); either way the result holds the one to keep. invalid_grant throws
 * SpotifyAuthError: the grant is gone, sign in again.
 */
export async function refreshToken(o: TokenRequestOptions & { clientId: string; token: SpotifyUserToken }): Promise<SpotifyUserToken> {
  const now = (o.now ?? Date.now)();
  const j = await tokenRequest({ grant_type: "refresh_token", refresh_token: o.token.refreshToken, client_id: o.clientId.trim() }, o);
  return tokenFrom(j, o.token, now);
}
