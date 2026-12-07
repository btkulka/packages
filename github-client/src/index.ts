// @btkulka/github-client: GitHub's REST API for Ben's apps. A personal access token in; who it signs in as,
// issue and pull request search and counts, notifications and the unread count, any other call, and the
// github.com addresses for the same searches. Built on @btkulka/http-kit. Browser-safe: no node:* imports, no Buffer.
// Source imports use .js extensions; no import.meta or top-level await (the CommonJS build needs neither).

export {
  createGitHubClient,
  GITHUB_API_URL,
  GITHUB_API_VERSION,
  lastPage,
  MAX_NOTIFICATIONS_PAGE_SIZE,
  MAX_SEARCH_PAGE_SIZE,
  type CallOptions,
  type GitHubClient,
  type GitHubClientOptions,
  type IssueCount,
  type NotificationsOptions,
  type SearchIssuesOptions,
  type UnreadCountOptions,
} from "./client.js";
export { GitHubAuthError, GitHubError, isGitHubError, type GitHubErrorDetail, type GitHubErrorInit } from "./errors.js";
export type {
  GitHubIssue,
  GitHubLabel,
  GitHubNotification,
  GitHubNotificationReason,
  GitHubSearchResult,
  GitHubUser,
  GitHubUserRef,
} from "./types.js";
export { GITHUB_WEB_URL, githubNotificationsUrl, githubSearchUrl, githubWebUrl, type GitHubSearchUrlOptions } from "./urls.js";
export { GITHUB_ENV, githubFromEnv, hasGitHubAuth, type GitHubCredential, type GitHubField } from "./credential.js";
export type { FetchLike, FetchLikeInit, FetchLikeResponse } from "@btkulka/http-kit";
