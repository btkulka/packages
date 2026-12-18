// The Benhäus credential (package.json › benhaus.credential): its one field, the environment variable it falls back
// to, and whether there's a token. The index never reads the environment itself: an app hands in process.env (or
// any map), or uses `@btkulka/civitai-client/key` (Node), which asks Benhäus.

/** The credential's fields and their environment variables. */
export const CIVITAI_ENV = { apiKey: "CIVITAI_API_KEY" } as const;

/** Other names apps have used for the key (orson's civitai MCP server read CIVIT_AI_API_KEY first). */
export const CIVITAI_ENV_ALIASES = ["CIVIT_AI_API_KEY"] as const;

/** The credential id Orson and Starfall share in Benhäus (it stays `civitai/orson` because Orson looks it up by it). */
export const CIVITAI_CREDENTIAL = "civitai/orson";

export type CivitaiCredential = { apiKey?: string };

const clean = (v: string | null | undefined) => v?.trim() || undefined;

/** The key from an environment (`process.env`, say): CIVITAI_API_KEY, else CIVIT_AI_API_KEY; trimmed, blank left out. */
export function civitaiFromEnv(env: Record<string, string | undefined>): CivitaiCredential {
  const apiKey = clean(env[CIVITAI_ENV.apiKey]) ?? CIVITAI_ENV_ALIASES.map((n) => clean(env[n])).find(Boolean);
  return apiKey ? { apiKey } : {};
}

/** True when there's a key. Whether Civitai takes it is another matter: `client.testToken()` asks. */
export function hasCivitaiAuth(f: { apiKey?: string | null } | null | undefined): boolean {
  return clean(f?.apiKey) !== undefined;
}
