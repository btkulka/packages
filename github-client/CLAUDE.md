# github-client

A shared, browser-safe GitHub REST client for Ben's apps: who the token is, issue and pull request search and counts, notifications and the unread count, any other call, and the github.com addresses for the same lists, with the token passed in, and a Benhäus credential adapter (`package.json` › `benhaus.credential`). README.md is the reference.

Built 2026-11-25 for Atlassian Hub (`D:/source/clients/atlassian-hub`, Ben's work dashboard: live counts on link tiles). BPM lists it on its own (every folder in `D:/source/packages` with a package.json is a package there).

## Brief

What was asked for: a shared `@btkulka/github-client` the hub's GitHub tile can count with (reviews waiting, open pull requests, unread notifications) and link from, reusable by any of Ben's apps. Built the way twilio-client and notion-client are: dual ESM+CJS, http-kit its only dependency, browser-safe (no `node:*`, no `Buffer`), node:test tests against a fake fetch, a typed GitHubError, a credential adapter (one field, `token`). Never call the real API with credentials to test.

## Build on the shared packages (BPM)

Ben's shared code lives in `D:/source/packages` (BPM in Benhäus; `benhaus list_packages` and `search_code` over MCP). This package depends on:

- `@btkulka/http-kit`: the fetch plumbing Ben's API clients share: FetchLike types and a default fetch, a typed HttpError, one request with a per-attempt timeout and AbortSignal that reads text first and parses JSON when it can, retries (429 waits Retry-After, 5xx and network errors back off, never an abort), an abortable sleep, UTF-8 safe base64, a Basic auth header and form encoding. Browser-safe. No runtime dependencies.

Rules:

- Before writing anything that could be shared, look in BPM first and use the package. Link one that isn't here yet with `"@btkulka/<name>": "file:../<name>"` and `npm install` (one install at a time here: the `.npm-lock` folder).
- Keep it free of app paths, settings and secrets: the app passes them in. Nothing writes to GitHub unless the app calls `request` with a write.
- Packages load from their `dist/`: run `npm run build` here after changing it.

## Icon

`icon.svg`: a fork, cognac for Professional, from the Claude Design canvas https://claude.ai/artifact/UUkLNvNfU35iHBMMWtTax6 (the Atlassian Hub icons: the app and its four client packages). `benhaus.config.json` has `logos.github-client` and a `libraries` row.

## State

`src/client.ts` (the client on http-kit's `send` and `retry`, so a 304 can be an answer: Bearer token, `application/vnd.github+json`, `X-GitHub-Api-Version` 2022-11-28 by default; `user` kept after the first success; `searchIssues`, `countIssues`, `notifications`, `unreadNotificationCount` with the `Link` header's last page and `If-Modified-Since` per `participating`, `pollIntervalSeconds`, `request` refusing other hosts; `lastPage`), `src/errors.ts` (`GitHubError` with `githubMessage`, `documentationUrl`, `rateLimited`, `errors`, `ssoUrl`; `GitHubAuthError` for no token, 401, a 403 on notifications (classic token needed) or for SAML SSO; `isGitHubError`; the `X-GitHub-SSO` parsers), `src/types.ts` (user, issue, search result with `ssoOrganizations`, notification), `src/urls.ts` (`githubSearchUrl`, `githubNotificationsUrl`, `githubWebUrl`), `src/credential.ts` (`GITHUB_ENV`, `githubFromEnv`, `hasGitHubAuth`), tests beside each against `src/fake-fetch.test.ts` (28, all passing).

Decisions: rate limits are thrown, never waited out (GitHub's last a minute or an hour; a tile should show the last number and come back). The unread count's `If-Modified-Since` comes straight from GitHub's polling advice; whether reading a thread on github.com changes `Last-Modified` isn't documented, hence `fresh: true`. The credential's test hints were checked against Benhäus's own `parseAdapter` and `runAdapterTest` (2026-11-25).

Left out on purpose: GraphQL, marking notifications read, paging helpers, GitHub Apps and OAuth, other search endpoints, `advanced_search`.
