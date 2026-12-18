# bitbucket-client

A shared, browser-safe Bitbucket Cloud REST 2.0 client for Ben's apps: who you are, repositories, pull requests, the ones you opened, your review queue, any other call, with the credentials passed in, and a Benhäus credential adapter (`package.json` › `benhaus.credential`). README.md is the reference.

Built 2026-11-25 for Atlassian Hub (`D:/source/clients/atlassian-hub`, Ben's work dashboard: live counts on link tiles). BPM lists it on its own (every folder in `D:/source/packages` with a package.json is a package there).

## Brief

What Ben asked for: Atlassian Hub's Bitbucket tile, pull requests waiting on his review and the ones he opened, the token kept in Benhäus Credentials. Built the way twilio-client and notion-client are: dual ESM+CJS, http-kit its only dependency, browser-safe (no `node:*`, no `Buffer`), node:test tests against a fake fetch, a typed BitbucketError, a credential adapter (email, token). Reusable by any of Ben's apps. Never call the real API from a test.

Facts it rests on (Atlassian's docs, Nov 2026): `https://api.bitbucket.org/2.0`; app passwords removed July 28 2026; API tokens with Basic auth, the Atlassian account email as user; scopes read:user, read:workspace, read:repository, read:pullrequest (`:bitbucket`); `GET /user`; `GET /workspaces/{ws}/pullrequests/{selected_user}`; no workspace-wide "I review" endpoint, so per repo `q=reviewers.uuid="{uuid}"`; `GET /repositories/{ws}?role=&sort=-updated_on`; paging `values`/`next`/`pagelen`/`size`; `fields=+values.participants`; errors `{type:"error", error:{message, detail}}`.

## Build on the shared packages (BPM)

Ben's shared code lives in `D:/source/packages` (BPM in Benhäus; `benhaus list_packages` and `search_code` over MCP). This package depends on:

- `@btkulka/http-kit` — The fetch plumbing Ben's API clients share: FetchLike types and a default fetch, a typed HttpError, one request with a per-attempt timeout and AbortSignal that reads text first and parses JSON when it can, retries (429 waits Retry-After, 5xx and network errors back off, never an abort), an abortable sleep, UTF-8 safe base64, a Basic auth header and form encoding. Browser-safe: no node:* imports, no Buffer. No runtime dependencies.

Rules:

- Before writing anything that could be shared, look in BPM first and use the package. Link one that isn't here yet with `"@btkulka/<name>": "file:../<name>"` and `npm install` (one install at a time here: the `.npm-lock` folder).
- Keep it free of app paths, settings and secrets: the app passes them in.
- Packages load from their `dist/`: run `npm run build` here after changing it.

## Icon

`icon.svg`: a pull-request mark, cognac for Professional, from the Claude Design canvas https://claude.ai/artifact/UUkLNvNfU35iHBMMWtTax6 (the Atlassian Hub icons: the app and its four client packages). `benhaus.config.json` has `logos.bitbucket-client` and a `libraries` row.

## State

`src/client.ts` (the client on http-kit: Basic auth, `next` followed only on Bitbucket's API host, query values encoded with `%20`, `user` kept after the first success, `repositories`, `pullRequests`, `authoredPullRequests`, `reviewQueue` with the workspace repo list kept 30 minutes and a concurrency limit, `request`), `src/review.ts` (`waitingOn`, `sameUser`, `eachLimited`), `src/errors.ts` (`BitbucketError` with `status`, `bitbucketMessage`, `detail`; `BitbucketAuthError` for 401, 403 and missing credentials; `isBitbucketError`), `src/credential.ts` (`BITBUCKET_ENV`, `bitbucketFromEnv`, `hasBitbucketAuth`), `src/types.ts`, tests beside each against `src/fake-fetch.test.ts` (28, all passing).

Choices beyond the plan: `waiting` also leaves out drafts (Bitbucket doesn't ask reviewers to look at a draft); a workspace whose repository list fails goes in `errors` under its own name; `reviewQueue` throws when `/user` fails, so a bad token never reads as zero; `repoCacheMs` is an option (default 30 minutes).

Not checked against the real API (no token here): that `fields=+values.reviewers` is accepted alongside `+values.participants` on the list endpoint, and the maximum `pagelen` for pull requests (50 is used, from memory of Bitbucket's docs). Left out on purpose: writes (typed), pipelines, commits and diffs, webhooks, listing workspaces, Data Center.
