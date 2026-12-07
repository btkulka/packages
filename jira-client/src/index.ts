// @btkulka/jira-client: Jira Cloud's REST API v3 for Ben's apps. A site, the Atlassian account email
// and an API token in; who you are, issue counts and searches by JQL, any other call, and links into Jira.
// Scoped tokens go through the api.atlassian.com gateway, found by itself.
// Built on @btkulka/http-kit. Browser-safe: no node:* imports, no Buffer.
// Source imports use .js extensions; no import.meta or top-level await (the CommonJS build needs neither).

export { createJiraClient, type CallOptions, type JiraClient, type JiraClientOptions, type JiraRoute, type SearchOptions } from "./client.js";
export { isJiraError, JiraAuthError, JiraError, type JiraErrorInit } from "./errors.js";
export { JIRA_GATEWAY_URL, jiraCloudId, jiraIssuesUrl, jiraIssueUrl, jiraSiteHost, type CloudIdOptions } from "./site.js";
export { hasJiraAuth, JIRA_ENV, jiraFromEnv, missingJiraFields, type JiraAuthFields, type JiraCredential, type JiraField } from "./credential.js";
export type { JiraIssue, JiraIssueFields, JiraSearchPage, JiraUser, JiraUserRef } from "./types.js";
export type { FetchLike, FetchLikeInit, FetchLikeResponse } from "@btkulka/http-kit";
