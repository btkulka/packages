// The site: its host from whatever was pasted, the links into Jira an app shows, and the site's
// cloudId (what the api.atlassian.com gateway addresses it by). No credentials go anywhere here.

import { defaultFetch, request, type FetchLike } from "@btkulka/http-kit";
import { invalid, JiraError, jiraError, wrap } from "./errors.js";

/** Where scoped tokens have to go: `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3/…`. */
export const JIRA_GATEWAY_URL = "https://api.atlassian.com";

/**
 * The site's host from whatever was pasted: `"https://Foo.atlassian.net/jira/software/projects"` →
 * `"foo.atlassian.net"`, `"foo.atlassian.net/"` → `"foo.atlassian.net"`. `""` for a blank or unreadable one.
 */
export function jiraSiteHost(input: string | null | undefined): string {
  const raw = (input ?? "").trim();
  if (!raw) return "";
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    return u.host.toLowerCase();
  } catch {
    return "";
  }
}

/** Jira's issue search showing a JQL query: `https://<site>/issues/?jql=<encoded>`. `""` without a site. */
export function jiraIssuesUrl(site: string, jql: string): string {
  const host = jiraSiteHost(site);
  return host ? `https://${host}/issues/?jql=${encodeURIComponent(jql)}` : "";
}

/** One issue's page: `https://<site>/browse/<KEY-1>`. `""` without a site or a key. */
export function jiraIssueUrl(site: string, key: string): string {
  const host = jiraSiteHost(site);
  const k = key.trim();
  return host && k ? `https://${host}/browse/${encodeURIComponent(k)}` : "";
}

export interface CloudIdOptions {
  /** Defaults to the global fetch. */
  fetch?: FetchLike;
  signal?: AbortSignal;
  /** Per attempt. Default 15 000. */
  timeoutMs?: number;
  /** Attempts in all for a 429, a 5xx, a timeout or a dropped connection. Default 3. */
  attempts?: number;
  /** The first backoff wait. Default 1 000. */
  baseDelayMs?: number;
}

/**
 * The site's cloudId, from `GET https://<site>/_edge/tenant_info` (public: no credentials are sent).
 * Throws a JiraError when the site is blank, doesn't answer, or answers without one.
 */
export async function jiraCloudId(site: string, o: CloudIdOptions = {}): Promise<string> {
  const host = jiraSiteHost(site);
  if (!host) throw invalid("No Jira site to look up: give its host, like your-site.atlassian.net.");
  const url = `https://${host}/_edge/tenant_info`;
  try {
    const r = await request(o.fetch ?? defaultFetch(), url, { method: "GET", headers: { Accept: "application/json" } }, {
      timeoutMs: o.timeoutMs ?? 15_000,
      attempts: o.attempts ?? 3,
      baseDelayMs: o.baseDelayMs ?? 1_000,
      signal: o.signal,
      label: "Jira GET /_edge/tenant_info",
      error: jiraError,
    });
    const id = (r.json as { cloudId?: unknown } | undefined)?.cloudId;
    if (typeof id !== "string" || !id.trim()) throw new JiraError(`Jira at ${host} answered tenant_info without a cloudId: is it a Jira Cloud site?`, { status: r.res.status, body: r.json ?? r.text, url });
    return id.trim();
  } catch (err) {
    throw wrap(err);
  }
}
