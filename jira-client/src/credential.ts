// The Benhäus credential (package.json › benhaus.credential): its field names and the environment
// variable each falls back to. The package never reads the environment itself: an app hands in
// process.env (or any map), or the fields loadCredential gave it.

/** The credential's fields and their environment variables. */
export const JIRA_ENV = {
  site: "JIRA_SITE",
  email: "JIRA_EMAIL",
  token: "JIRA_API_TOKEN",
} as const;

export type JiraField = keyof typeof JIRA_ENV;

/** The credential's fields, any of them missing. Fits `createJiraClient` once all three are there. */
export type JiraCredential = { [K in JiraField]?: string };

/** What a sign-in needs. */
export interface JiraAuthFields {
  site?: string | null;
  email?: string | null;
  token?: string | null;
}

const clean = (v: string | null | undefined) => v?.trim() || undefined;

/** The credential's fields from an environment (`process.env`, say): each trimmed, the blank ones left out. */
export function jiraFromEnv(env: Record<string, string | undefined>): JiraCredential {
  const out: JiraCredential = {};
  for (const [field, name] of Object.entries(JIRA_ENV) as [JiraField, string][]) {
    const v = clean(env[name]);
    if (v) out[field] = v;
  }
  return out;
}

/** The fields a sign-in lacks, in the credential's order: `["token"]`. Empty when it can sign in. */
export function missingJiraFields(f: JiraAuthFields): JiraField[] {
  return (Object.keys(JIRA_ENV) as JiraField[]).filter((k) => !clean(f[k]));
}

/** True when the site, the email and the token are all there. */
export function hasJiraAuth(f: JiraAuthFields): boolean {
  return missingJiraFields(f).length === 0;
}
