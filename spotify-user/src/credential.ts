// The Benhäus credential (package.json › benhaus.credential): one field, the app's client ID, and the
// environment variable it falls back to. PKCE needs no client secret. The package never reads the
// environment itself: an app hands in process.env (or the fields loadCredential gave it).

/** The credential's fields and their environment variables. */
export const SPOTIFY_USER_ENV = { clientId: "SPOTIFY_CLIENT_ID" } as const;

export type SpotifyUserField = keyof typeof SPOTIFY_USER_ENV;

export type SpotifyUserCredential = { [K in SpotifyUserField]?: string };

const clean = (v: string | null | undefined) => v?.trim() || undefined;

/** The client ID from an environment (`process.env`, say), trimmed; left out when blank. */
export function spotifyUserFromEnv(env: Record<string, string | undefined>): SpotifyUserCredential {
  const clientId = clean(env[SPOTIFY_USER_ENV.clientId]);
  return clientId ? { clientId } : {};
}

/** A Spotify client ID is 32 hex characters. */
export function isSpotifyClientId(v: string | null | undefined): boolean {
  return /^[0-9a-f]{32}$/i.test(clean(v) ?? "");
}
