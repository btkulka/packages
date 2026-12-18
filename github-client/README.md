# @btkulka/github-client

GitHub's REST API for Ben's apps: a personal access token in, and the calls a dashboard makes:

- **who the token is**: `user()`, kept after the first answer;
- **issue and pull request search**: a page of results, or only the count for a tile (one item a page, so it's cheap);
- **notifications**: a page of threads, or the unread count, asked again with `If-Modified-Since` so a "nothing changed" answer costs nothing;
- **any other call**: `request(method, path, body)`;
- **github.com addresses** for the same searches and the inbox, so a tile opens the list it counts.

The token is passed in; the package never reads env or `.env` (`githubFromEnv` reads the map an app hands it). It is built on [`@btkulka/http-kit`](../http-kit): a per-attempt timeout, the caller's `AbortSignal`, and a 5xx or a dropped connection that backs off. An abort or a 4xx is never retried. A rate limit isn't either, because GitHub's last a minute (search allows 30 a minute) or an hour. It's thrown with `rateLimited` and `retryAfterMs` so the app comes back later. Browser-safe: no `node:*` imports, no `Buffer`. ESM and CommonJS builds. GitHub Enterprise Server works through `baseUrl`.

```json
"dependencies": { "@btkulka/github-client": "file:../packages/github-client" }
```

Build it first (`npm run build` here, or in the packages home); apps load `dist/`.

Icon: `icon.svg` is a fork (two commit dots joining one trunk) on the Benhäus app-icon plate, in the Professional vertical's cognac, one of a family with jira-client, bitbucket-client and dx-client. It was designed on the Claude Design canvas https://claude.ai/artifact/UUkLNvNfU35iHBMMWtTax6 with the Benhäus design system, shown there at 256, 88, 32 and 20. BPM draws it through `benhaus.config.json` (`logos` and the `libraries` row).

## The credential, from Benhäus

`package.json` declares the credential (`benhaus.credential`), so Benhäus offers **GitHub** in Settings › Credentials › Add:

| Field | Env | |
|---|---|---|
| `token` | `GITHUB_TOKEN` | secret; a personal access token, made at [github.com/settings/tokens](https://github.com/settings/tokens) |

**Which token**: a **classic** token with the `repo` and `notifications` scopes covers everything here. For a work org with SAML SSO, also press **Configure SSO › Authorize** beside the token on that page. Without it, GitHub quietly leaves that org's issues and pull requests out of searches (the client says which orgs in `ssoOrganizations`) and refuses its repos with a 403 carrying the authorize address (`ssoUrl`). A fine-grained token (`github_pat_…`) can search, but GitHub won't let one read notifications: those calls throw a `GitHubAuthError` saying a classic token is needed.

Its Test is `GET https://api.github.com/user` with `Authorization: Bearer {token}`, `Accept: application/vnd.github+json` and `X-GitHub-Api-Version: 2022-11-28`. A 200 means the token works. A passing test also shows the SSO reminder. Its hints name a refused token (401), a used-up rate limit (403 mentioning "rate limit") and any other 403.

An app reads it with [`@btkulka/benhaus-client`](../benhaus-client)'s `loadCredential`, which falls back to the environment when Benhäus is closed. The field name is the client's option name, so it goes straight in:

```ts
import { loadCredential } from "@btkulka/benhaus-client";
import { createGitHubClient, GITHUB_ENV } from "@btkulka/github-client";

const cred = await loadCredential("github/<app>", { app: "<app>", env: GITHUB_ENV, required: ["token"] });
const gh = createGitHubClient({ token: cred?.fields.token });
```

Without a token the client still makes; every call then throws `GitHubAuthError` (status 0) without a request.

## API

```ts
import { createGitHubClient, githubNotificationsUrl, githubSearchUrl, isGitHubError } from "@btkulka/github-client";

const gh = createGitHubClient({ token });

const me = await gh.user();                                                       // { login, id, name, avatar_url, html_url }
const reviews = await gh.countIssues("is:pr is:open review-requested:@me");       // { count, incomplete }
const mine = await gh.searchIssues("is:pr is:open author:@me", { perPage: 10, sort: "updated" });
const unread = await gh.unreadNotificationCount();                                // a number

// The tile's link: @me swapped for the login, since the web's search pages may not take it.
const href = githubSearchUrl("is:pr is:open review-requested:@me", { login: me.login });  // https://github.com/pulls?q=…
const inbox = githubNotificationsUrl();                                                  // https://github.com/notifications

try {
  await gh.unreadNotificationCount();
} catch (err) {
  if (isGitHubError(err) && err.rateLimited) { /* come back after err.retryAfterMs */ }
}
```

GitHub's own field names stay as GitHub writes them in what comes back (`total_count`, `html_url`, `updated_at`), so its REST reference reads straight across; this package's options are camelCase and become GitHub's parameters (`perPage` → `per_page`).

`createGitHubClient(options)`

| Option | Default | |
|---|---|---|
| `token` | required | Empty: every call throws `GitHubAuthError` without a request. |
| `fetch` | global `fetch` | `(url, init) => Promise<{ ok, status, headers?, text() }>`. |
| `baseUrl` | `https://api.github.com` | GitHub Enterprise Server: `https://<host>/api/v3`. |
| `apiVersion` | `2022-11-28` | The `X-GitHub-Api-Version` header. GitHub's default; supported until at least 2028. |
| `userAgent` | none | A `User-Agent` header. GitHub wants one; Node's fetch and browsers send their own. |
| `timeoutMs` | 15 000 | Per attempt. |
| `attempts` | 3 | In all, for a 5xx, a timeout or a dropped connection. Rate limits are never retried. |
| `baseDelayMs` | 1 000 | The first backoff wait, doubled each retry. |

Every request sends `Authorization: Bearer <token>`, `Accept: application/vnd.github+json` and `X-GitHub-Api-Version`. Calls (each takes `{ signal }`):

| Call | GitHub | |
|---|---|---|
| `user()` | `GET /user` | Who the token signs in as. Kept after the first success (a failure isn't kept), so asking every refresh costs nothing. |
| `searchIssues(q, { perPage?, page?, sort?, order? })` | `GET /search/issues` | One page: `{ total_count, incomplete_results, items }`, plus `ssoOrganizations` (org ids) when GitHub left SSO-protected orgs out (`X-GitHub-SSO: partial-results`). `perPage` 1 to 100 (GitHub's default 30); only the first 1 000 results can be paged to. `order` goes only with `sort`. 30 searches a minute. |
| `countIssues(q)` | `GET /search/issues?per_page=1` | `{ count, incomplete }` (and `ssoOrganizations`). A search, so it shares the 30 a minute. |
| `notifications({ all?, participating?, perPage?, page?, since?, before? })` | `GET /notifications` | One page of threads, newest first. Unread only unless `all`. `perPage` 1 to 50. Needs a classic token. |
| `unreadNotificationCount({ participating?, fresh? })` | `GET /notifications?per_page=1` | GitHub sends no count, so this asks for one thread a page and reads the page number in the `Link` header's `rel="last"`. With no `Link` header, the threads on the page are all there are (0 or 1). The next ask sends the last answer's `Last-Modified` as `If-Modified-Since`, and a 304 (free, not counted against the rate limit) gives the last count. `fresh: true` skips that, for when a thread was read on github.com and the count should drop. Counts with and without `participating` are kept apart. Needs a classic token. |
| `pollIntervalSeconds` | | GitHub's `X-Poll-Interval` from the last notifications answer (usually 60), or null: the fewest seconds to wait before asking again. |
| `request(method, path, body?)` | anything | `path` is under `baseUrl` (`/repos/o/r/pulls`), or a whole address under it (a `Link` header's next page). An address on another host is refused, so the token never goes there. A body goes as JSON. |

Search queries: GitHub wants `is:pr` or `is:issue` in them. `@me` works in qualifiers (`author:@me`, `assignee:@me`, `involves:@me`). `review-requested:@me` counts requests to Ben's teams too; `user-review-requested:@me` only those to him by name. A few a tile might use:

| Tile | `q` |
|---|---|
| Reviews waiting on me | `is:pr is:open review-requested:@me archived:false` |
| My open pull requests | `is:pr is:open author:@me archived:false` |
| Issues assigned to me | `is:issue is:open assignee:@me archived:false` |

Helpers:

- `githubSearchUrl(q, { web?, login? })`: the github.com page for a search. A pull request search (`is:pr`, `is:pull-request`, `type:pr`) goes to `<web>/pulls?q=…`, anything else to `<web>/search?q=…&type=issues`. With `login`, every `@me` becomes that login. `web` defaults to `https://github.com`.
- `githubNotificationsUrl(web?)`: `<web>/notifications`.
- `githubWebUrl(baseUrl?)`: the site for an API address (`https://api.github.com` → `https://github.com`, `https://<host>/api/v3` → `https://<host>`), to hand to the two above on Enterprise.
- `githubFromEnv(env)` (the token from `GITHUB_TOKEN`, trimmed), `hasGitHubAuth(fields)`, `GITHUB_ENV`, `lastPage(link)` (the page number in a `Link` header's `rel="last"`), `GITHUB_API_URL`, `GITHUB_API_VERSION`, `GITHUB_WEB_URL`, `MAX_SEARCH_PAGE_SIZE` (100), `MAX_NOTIFICATIONS_PAGE_SIZE` (50).

## Errors

Every failure is a `GitHubError` (an `HttpError` from http-kit, so `status`, `body`, `url`, `retryAfterMs` and `kind` are there). Its message is `GitHub <status>: <what GitHub said>` (or the first 200 characters of a body that isn't JSON), and it carries:

- `status`: the HTTP status, or 0 when no answer came (`kind` `timeout`, `network` or `aborted`) or there was no token;
- `githubMessage` and `documentationUrl`: GitHub's `message` and `documentation_url`;
- `errors`: a 422's `errors` (`resource`, `field`, `code`, `message`), or `[]`;
- `rateLimited`: a 429, or a 403 with `x-ratelimit-remaining: 0`, a `Retry-After`, or "rate limit" in the message. `retryAfterMs` is then the `Retry-After`, or the time until `x-ratelimit-reset`. Never retried;
- `ssoUrl`: on a 403 for an org with SAML SSO, the address that authorizes the token (from `X-GitHub-SSO: required; url=…`; it expires after an hour).

A `GitHubAuthError` is no token, a 401, a 403 on `/notifications` that isn't a rate limit (a fine-grained token, or a classic one without the `notifications` or `repo` scope; its message says a classic token is needed), or a 403 for SAML SSO. `isGitHubError(err, 404)` checks the class and the status in one go.

## Left out

Only what Atlassian Hub needs now, plus `request` for the rest. Not covered: GraphQL, marking notifications read, paging helpers (follow the `Link` header with `request`), GitHub Apps and OAuth sign-in, the search endpoints other than issues, `advanced_search` and `search_type`, and conditional requests on anything but the unread count.

## Working on it

`npm run build` here (or in the packages home); `npm test` runs `src/*.test.ts` against a fake `fetch` (`src/fake-fetch.test.ts`), so nothing talks to GitHub. Source imports use `.js` extensions; no `import.meta` or top-level `await` (the CommonJS build needs neither).

## Consumers

- **Atlassian Hub** (`D:/source/clients/atlassian-hub`), next: review and pull request counts on its GitHub tile, the unread notification count, and the tile links from `githubSearchUrl` and `githubNotificationsUrl`.
