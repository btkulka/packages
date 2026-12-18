// The Benhäus credential (package.json › benhaus.credential): its one field, the environment variable it falls
// back to, and whether there's a token. The package never reads the environment itself: an app hands in process.env
// (or any map), or the fields loadCredential gave it.

/** The credential's fields and their environment variables. */
export const TODOIST_ENV = { token: "TODOIST_API_TOKEN" } as const;

export type TodoistField = keyof typeof TODOIST_ENV;

/** The credential's fields, any of them missing. Fits `createTodoistClient` as it is. */
export type TodoistCredential = { [K in TodoistField]?: string };

const clean = (v: string | null | undefined) => v?.trim() || undefined;

/** The credential's fields from an environment (`process.env`, say): trimmed, a blank one left out. */
export function todoistFromEnv(env: Record<string, string | undefined>): TodoistCredential {
  const out: TodoistCredential = {};
  for (const [field, name] of Object.entries(TODOIST_ENV) as [TodoistField, string][]) {
    const v = clean(env[name]);
    if (v) out[field] = v;
  }
  return out;
}

/** True when there's a token to sign in with. Whether Todoist takes it is another matter: `client.user()` asks. */
export function hasTodoistAuth(f: { token?: string | null }): boolean {
  return clean(f.token) !== undefined;
}
