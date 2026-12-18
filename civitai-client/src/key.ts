// The API key, from the first place that has one (Node only: `@btkulka/civitai-client/key`, never the index):
//   1. Benhäus › Settings › Credentials, the `civitai/orson` credential (field apiKey),
//   2. CIVITAI_API_KEY (or CIVIT_AI_API_KEY) in the environment, for when Benhäus is closed.
// The key is never printed or logged. Civitai works without one for search and lookups; about half the model
// downloads need one.

import { loadCredential } from "@btkulka/benhaus-client";
import { CIVITAI_CREDENTIAL, CIVITAI_ENV, civitaiFromEnv } from "./credential.js";

/** The key, or undefined when neither Benhäus nor the environment has one. `app` is the reader Benhäus shows. */
export async function loadCivitaiKey(o: { credential?: string; app?: string; env?: Record<string, string | undefined> } = {}): Promise<string | undefined> {
  const env = o.env ?? process.env;
  try {
    const c = await loadCredential(o.credential ?? CIVITAI_CREDENTIAL, { app: o.app ?? "civitai-client", env: { ...CIVITAI_ENV }, source: env, required: ["apiKey"] });
    if (c?.fields.apiKey) return c.fields.apiKey;
  } catch {
    // Benhäus answered with an error: fall back to the environment.
  }
  return civitaiFromEnv(env).apiKey;
}
