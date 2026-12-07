// The Benhäus credential (package.json › benhaus.credential): its field names and the environment
// variable each falls back to. The package never reads the environment itself: an app hands in
// process.env (or any map), or the fields loadCredential gave it.

/** The credential's fields and their environment variables. */
export const BITBUCKET_ENV = {
  email: "BITBUCKET_EMAIL",
  token: "BITBUCKET_API_TOKEN",
} as const;

export type BitbucketField = keyof typeof BITBUCKET_ENV;

/** The credential's fields, either of them missing. Fits `createBitbucketClient` once both are there. */
export type BitbucketCredential = { [K in BitbucketField]?: string };

/** What a sign-in needs. */
export interface BitbucketAuthFields {
  email?: string | null;
  token?: string | null;
}

const clean = (v: string | null | undefined) => v?.trim() || undefined;

/** The credential's fields from an environment (`process.env`, say): each trimmed, the blank ones left out. */
export function bitbucketFromEnv(env: Record<string, string | undefined>): BitbucketCredential {
  const out: BitbucketCredential = {};
  for (const [field, name] of Object.entries(BITBUCKET_ENV) as [BitbucketField, string][]) {
    const v = clean(env[name]);
    if (v) out[field] = v;
  }
  return out;
}

/** True when the email and the token are both there. */
export function hasBitbucketAuth(f: BitbucketAuthFields): boolean {
  return Boolean(clean(f.email) && clean(f.token));
}
