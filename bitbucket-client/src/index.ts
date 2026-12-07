// @btkulka/bitbucket-client: Bitbucket Cloud's REST API 2.0 for Ben's apps. The Atlassian account
// email and an API token in; who you are, repositories, pull requests, the ones you opened, your
// review queue, and any other call.
// Built on @btkulka/http-kit. Browser-safe: no node:* imports, no Buffer.
// Source imports use .js extensions; no import.meta or top-level await (the CommonJS build needs neither).

export {
  BITBUCKET_API_URL,
  BITBUCKET_PULL_REQUESTS_URL,
  bitbucketPullRequestsUrl,
  createBitbucketClient,
  MAX_PAGELEN,
  type AuthoredPullRequestsOptions,
  type BitbucketClient,
  type BitbucketClientOptions,
  type CallOptions,
  type PullRequestsOptions,
  type RepositoriesOptions,
  type ReviewQueue,
  type ReviewQueueOptions,
} from "./client.js";
export { BitbucketAuthError, BitbucketError, isBitbucketError, type BitbucketErrorInit } from "./errors.js";
export { sameUser, waitingOn, type BitbucketIdentity } from "./review.js";
export { BITBUCKET_ENV, bitbucketFromEnv, hasBitbucketAuth, type BitbucketAuthFields, type BitbucketCredential, type BitbucketField } from "./credential.js";
export type {
  BitbucketLink,
  BitbucketPage,
  BitbucketParticipant,
  BitbucketPullRequest,
  BitbucketPullRequestState,
  BitbucketRepository,
  BitbucketUser,
  BitbucketUserRef,
} from "./types.js";
export type { FetchLike, FetchLikeInit, FetchLikeResponse } from "@btkulka/http-kit";
