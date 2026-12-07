// The Benhäus credential (package.json › benhaus.credential): its one field, the environment variable it
// falls back to, and whether there's a token. The package never reads the environment itself: an app hands
// in process.env (or any map), or the fields loadCredential gave it.

/** The credential's fields and their environment variables. */
export const DX_ENV = { token: "DX_API_TOKEN" } as const;

export type DxField = keyof typeof DX_ENV;

/** The credential's fields, any of them missing. Fits `createDxClient` as it is. */
export type DxCredential = { [K in DxField]?: string };

const clean = (v: string | null | undefined) => v?.trim() || undefined;

/** The credential's fields from an environment (`process.env`, say): trimmed, a blank one left out. */
export function dxFromEnv(env: Record<string, string | undefined>): DxCredential {
  const out: DxCredential = {};
  for (const [field, name] of Object.entries(DX_ENV) as [DxField, string][]) {
    const v = clean(env[name]);
    if (v) out[field] = v;
  }
  return out;
}

/** True when there's a token to sign in with. Whether DX takes it is another matter: `client.whoami()` asks. */
export function hasDxAuth(f: { token?: string | null }): boolean {
  return clean(f.token) !== undefined;
}
