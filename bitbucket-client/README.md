# @btkulka/bitbucket-client

Bitbucket Cloud's REST API 2.0 for Ben's apps: the Atlassian account email and an API token in, and the calls a dashboard makes:

- **who you are**: `user`, kept after the first answer;
- **repositories**: a workspace's, by your role on them, newest first if you like;
- **pull requests**: a repository's, by state and Bitbucket's query language;
- **yours**: the pull requests you opened, across a workspace;
- **your review queue**: open pull requests where you're a reviewer, across your most recently updated repositories, and which of them still wait on you;
- **anything else**: `request`, any call under `/2.0`.

App passwords stopped working on July 28 2026; API tokens replace them, with Basic auth whose user is the **Atlassian account email** (not the Bitbucket username).

The credentials are passed in; the package never reads env or `.env` (`bitbucketFromEnv` reads the map an app hands it). It is built on [`@btkulka/http-kit`](../http-kit): a per-attempt timeout, the caller's `AbortSignal`, a 429 that waits out `Retry-After`, a 5xx or a dropped connection that backs off, and an abort or another 4xx never retried. Browser-safe: no `node:*` imports, no `Buffer` (Basic auth through http-kit's helper). ESM and CommonJS builds.

```json
"dependencies": { "@btkulka/bitbucket-client": "file:../packages/bitbucket-client" }
```

Build it first (`npm run build` here, or in the packages home); apps load `dist/`.

Icon: `icon.svg` is a pull-request mark (two lanes, the second turning back into the first) on the Benhäus app-icon plate, in the Professional vertical's cognac, one of a family with jira-client, github-client and dx-client. It was designed on the Claude Design canvas https://claude.ai/artifact/UUkLNvNfU35iHBMMWtTax6 with the Benhäus design system, shown there at 256, 88, 32 and 20. BPM draws it through `benhaus.config.json` (`logos` and the `libraries` row).

## The credential, from Benhäus

`package.json` declares the credential (`benhaus.credential`), so Benhäus offers **Bitbucket** in Settings › Credentials › Add with these fields (each with its environment variable, which `BITBUCKET_ENV` lists too):

| Field | Env | |
|---|---|---|
| `email` | `BITBUCKET_EMAIL` | the email you sign in to Atlassian with |
| `token` | `BITBUCKET_API_TOKEN` | secret; an API token made for Bitbucket at [id.atlassian.com › Security › API tokens](https://id.atlassian.com/manage-profile/security/api-tokens) ("Create API token with scopes", app Bitbucket) |

The token wants the scopes `read:user:bitbucket`, `read:workspace:bitbucket`, `read:repository:bitbucket` and `read:pullrequest:bitbucket`. It's usually a different token from Jira's: a scoped token is made for one app, and Jira also takes unscoped ones, which Bitbucket doesn't.

Its Test is `GET https://api.bitbucket.org/2.0/user` with Basic auth `email:token` (200 means it works). Its hints name a refused sign-in (401: the email, not the username; a Bitbucket token; app passwords are gone) and a token without `read:user` (403).

An app reads it with [`@btkulka/benhaus-client`](../benhaus-client)'s `loadCredential`, which falls back to the environment when Benhäus is closed. The field names are the client's option names, so the fields go straight in:

```ts
import { loadCredential } from "@btkulka/benhaus-client";
import { BITBUCKET_ENV, createBitbucketClient } from "@btkulka/bitbucket-client";

const cred = await loadCredential("bitbucket/<app>", { app: "<app>", env: BITBUCKET_ENV, required: ["email", "token"] });
const bitbucket = createBitbucketClient({ email: cred?.fields.email, token: cred?.fields.token });
```

Without credentials the client still makes; every call then throws `BitbucketAuthError` (status 0) without a request, its message naming what's missing.

## API

```ts
import { bitbucketPullRequestsUrl, createBitbucketClient } from "@btkulka/bitbucket-client";

const bitbucket = createBitbucketClient({ email, token });

const me = await bitbucket.user();                                         // uuid (with braces), display_name, links.avatar.href
const mine = await bitbucket.authoredPullRequests("acme");                 // open ones I opened, across the workspace
const queue = await bitbucket.reviewQueue({ workspaces: ["acme"] });
queue.waiting.length;                                                      // the tile's number
queue.errors;                                                              // [{ repo: "acme/secret", message: "Bitbucket 403: …" }]
const href = bitbucketPullRequestsUrl();                                   // https://bitbucket.org/dashboard/pullrequests
```

Bitbucket's own field names stay as Bitbucket writes them in what comes back (`display_name`, `full_name`, `updated_on`, `links.html.href`), so its API reference reads straight across.

`createBitbucketClient(options)`

| Option | Default | |
|---|---|---|
| `email`, `token` | required | Basic auth as `email:token`. Either empty: every call throws `BitbucketAuthError` without a request. |
| `fetch` | global `fetch` | `(url, init) => Promise<{ ok, status, headers?, text() }>`. |
| `baseUrl` | `https://api.bitbucket.org/2.0` | |
| `timeoutMs` | 15 000 | Per attempt. |
| `attempts` | 3 | In all, for a 429, a 5xx, a timeout or a dropped connection. `1` turns retries off. |
| `baseDelayMs` | 1 000 | The first backoff wait, doubled each retry; a 429's `Retry-After` replaces it. |
| `repoCacheMs` | 30 minutes | How long `reviewQueue` keeps a workspace's repository list; `0` keeps nothing. |

Calls (every call takes `{ signal }`; paths are under `/2.0`):

| Call | Bitbucket | |
|---|---|---|
| `user()` | `GET /user` | `uuid`, `account_id`, `display_name`, `nickname`, `links.avatar.href`, `links.html.href`. Kept after the first success. |
| `repositories(workspace, { role?, q?, sort?, max = 100 })` | `GET /repositories/{workspace}` | `role` `member`, `contributor`, `admin` or `owner`; `sort` `-updated_on`. Follows `next` up to `max`. |
| `pullRequests("workspace/repo", { state?, q?, fields?, max = 100 })` | `GET /repositories/{ws}/{repo}/pullrequests` | Bitbucket's default state is OPEN. Lists leave out `participants` and `reviewers` unless `fields` asks (`+values.participants`); a `fields` without `+` replaces what comes back, so keep `next` in it or paging stops. |
| `authoredPullRequests(workspace, { state = "OPEN", user?, max = 100 })` | `GET /workspaces/{ws}/pullrequests/{user}` | `user` a uuid with braces or an account id; default you. |
| `reviewQueue({ repos?, workspaces?, repoLimit = 30, concurrency = 6 })` | see below | `{ pullRequests, waiting, repos, errors }`. |
| `request(method, pathOrUrl, body?)` | anything | `request("GET", "/workspaces/acme/members")`. A full address is followed only on Bitbucket's API host (a `next` link), never another host with the credentials. |

Every value in a query is URL-encoded with `%20` for a space, so `q` arrives as written: `q: 'reviewers.uuid="{…}" AND state="OPEN"'`. `pagelen` is set from `max` (10 to 100 for repositories, up to 50 for pull requests).

Helpers: `bitbucketPullRequestsUrl()` (Bitbucket's own page of your pull requests, every workspace), `waitingOn(pr, me)` (the review queue's rule, below), `sameUser(a, b)` (the same person by uuid, with or without braces, any case, or by account id), `bitbucketFromEnv(env)`, `hasBitbucketAuth(fields)`, `BITBUCKET_ENV`, `BITBUCKET_API_URL`, `BITBUCKET_PULL_REQUESTS_URL`, `MAX_PAGELEN`.

## The review queue

Bitbucket has no workspace-wide "pull requests I review": only per repository, with `q=reviewers.uuid="{me}"`. So `reviewQueue` asks each repository:

1. Which repositories: `repos` as given (`workspace/repo`, each once), or for each of `workspaces` the repositories you're a contributor on, most recently updated first, up to `repoLimit` per workspace. That list is kept for `repoCacheMs` (30 minutes) per workspace, so a tile refreshing every few minutes asks for it twice an hour.
2. Each repository's open pull requests where you're a reviewer, with `fields=+values.participants,+values.reviewers` so the votes come too, at most `concurrency` repositories at a time.
3. `pullRequests` is all of them, most recently updated first; `waiting` the ones that wait on you: open, not a draft, not yours, and you've neither approved nor requested changes.

A repository that fails (a 403 on a private one, a 404 on one that moved) goes in `errors` as `{ repo, message }`, and the rest still count; so does a workspace whose list fails, under its own name. Your own sign-in failing (`/user`) throws, so a bad token never shows as zero, and so does an abort.

## Errors

Every failure is a `BitbucketError` (an `HttpError` from http-kit, so `status`, `body`, `url`, `retryAfterMs` and `kind` are there). Its message is `Bitbucket <status>: <Bitbucket's message> (<its detail>)` (or the first 200 characters of a body that isn't JSON), and it carries:

- `status`: the HTTP status, or 0 when no answer came (`kind` `timeout`, `network` or `aborted`) or there were no credentials;
- `bitbucketMessage` and `detail`: Bitbucket's `error.message` and `error.detail` as it sent them (`detail` is often the useful half of a 400, what's wrong with a `q`).

A 401, a 403 and missing credentials are a `BitbucketAuthError`. `isBitbucketError(err, 404)` checks the class and the status in one go.

## Left out

Only what a dashboard reads is here, plus `request` for the rest. Not covered: writes (approving, commenting, merging; through `request` they work, untyped), pipelines, commits and diffs, webhooks, OAuth consumers, workspace access tokens' own quirks, and Bitbucket Data Center (Cloud only). There's no call listing your workspaces: name them.

## Working on it

`npm run build` here (or in the packages home); `npm test` runs `src/*.test.ts` against a fake `fetch` (`src/fake-fetch.test.ts`), so nothing talks to Bitbucket. Source imports use `.js` extensions; no `import.meta` or top-level `await` (the CommonJS build needs neither).

## Consumers

- **Atlassian Hub** (`D:/source/clients/atlassian-hub`, Ben's work dashboard): the Bitbucket tile's review queue and authored pull requests (next).
