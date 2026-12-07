// The Benhäus credential (package.json › benhaus.credential): its one field, the environment variable it
// falls back to, and whether there's a token. The package never reads the environment itself: an app hands
// in process.env (or any map), or the fields loadCredential gave it.

/** The credential's fields and their environment variables. */
export const GITHUB_ENV = { token: "GITHUB_TOKEN" } as const;

export type GitHubField = keyof typeof GITHUB_ENV;

/** The credential's fields, any of them missing. Fits `createGitHubClient` as it is. */
export type GitHubCredential = { [K in GitHubField]?: string };

const clean = (v: string | null | undefined) => v?.trim() || undefined;

/** The credential's fields from an environment (`process.env`, say): trimmed, a blank one left out. */
export function githubFromEnv(env: Record<string, string | undefined>): GitHubCredential {
  const out: GitHubCredential = {};
  for (const [field, name] of Object.entries(GITHUB_ENV) as [GitHubField, string][]) {
    const v = clean(env[name]);
    if (v) out[field] = v;
  }
  return out;
}

/** True when there's a token to sign in with. Whether GitHub takes it is another matter: `client.user()` asks. */
export function hasGitHubAuth(f: { token?: string | null }): boolean {
  return clean(f.token) !== undefined;
}
