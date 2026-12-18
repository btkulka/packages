# jira-client

A shared, browser-safe Jira Cloud REST v3 client for Ben's apps: who you are, issue counts and searches by JQL, any other call, links into Jira, with the credentials passed in, and a Benhäus credential adapter (`package.json` › `benhaus.credential`). README.md is the reference.

Built 2026-11-25 for Atlassian Hub (`D:/source/clients/atlassian-hub`, Ben's work dashboard: live counts on link tiles). BPM lists it on its own (every folder in `D:/source/packages` with a package.json is a package there).

## Brief

What Ben asked for: Atlassian Hub's Jira tile with assigned-issue counts, the API token kept in Benhäus Credentials. Built the way twilio-client and notion-client are: dual ESM+CJS, http-kit its only dependency, browser-safe (no `node:*`, no `Buffer`), node:test tests against a fake fetch, a typed JiraError, a credential adapter (site, email, token). Reusable by any of Ben's apps. Never call the real API from a test.

Facts it rests on (Atlassian's docs, Nov 2026): Basic auth `email:apiToken`; `POST /rest/api/3/search/approximate-count` (`{jql}` → `{count}`, bounded JQL, read:jira-work); `GET|POST /rest/api/3/search/jql` (`nextPageToken`, `isLast`, no total, only `id` unless `fields`); the old `/rest/api/3/search` answers 410; scoped tokens only through `https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3/…` (401 or empty results on the site); cloudId from `GET https://<site>/_edge/tenant_info`; errors `{errorMessages, errors}`.

## Build on the shared packages (BPM)

Ben's shared code lives in `D:/source/packages` (BPM in Benhäus; `benhaus list_packages` and `search_code` over MCP). This package depends on:

- `@btkulka/http-kit` — The fetch plumbing Ben's API clients share: FetchLike types and a default fetch, a typed HttpError, one request with a per-attempt timeout and AbortSignal that reads text first and parses JSON when it can, retries (429 waits Retry-After, 5xx and network errors back off, never an abort), an abortable sleep, UTF-8 safe base64, a Basic auth header and form encoding. Browser-safe: no node:* imports, no Buffer. No runtime dependencies.

Rules:

- Before writing anything that could be shared, look in BPM first and use the package. Link one that isn't here yet with `"@btkulka/<name>": "file:../<name>"` and `npm install` (one install at a time here: the `.npm-lock` folder).
- Keep it free of app paths, settings and secrets: the app passes them in.
- Packages load from their `dist/`: run `npm run build` here after changing it.

## Icon

`icon.svg`: a ticket, cognac for Professional, from the Claude Design canvas https://claude.ai/artifact/UUkLNvNfU35iHBMMWtTax6 (the Atlassian Hub icons: the app and its four client packages). `benhaus.config.json` has `logos.jira-client` and a `libraries` row.

## State

`src/client.ts` (the client on http-kit: Basic auth, the "auto" route that checks `/myself` on the site once and moves to the gateway on a 401, one shared check and one shared cloudId lookup, `myself`, `count`, `search`, `request`), `src/errors.ts` (`JiraError` with `status`, `errorMessages`, `errors`; `JiraAuthError` for 401, 403 and missing credentials; `isJiraError`), `src/site.ts` (`jiraSiteHost`, `jiraIssuesUrl`, `jiraIssueUrl`, `jiraCloudId`, `JIRA_GATEWAY_URL`), `src/credential.ts` (`JIRA_ENV`, `jiraFromEnv`, `hasJiraAuth`, `missingJiraFields`), `src/types.ts`, tests beside each against `src/fake-fetch.test.ts` (32, all passing).

One change from the plan: "auto" checks the route with `GET /myself` before its first call instead of waiting for a 401 on that call, because a scoped token on the site can get empty search results rather than a 401, which a count tile would show as a quiet day. `myself()` first costs nothing extra (the check is that call).

Not checked against the real API (no token here): the gateway's exact 401 body, and whether a scoped token's site search really comes back empty rather than 401. Left out on purpose: issue writes (typed), agile boards and sprints, Service Management, webhooks, OAuth 3LO, Data Center.
