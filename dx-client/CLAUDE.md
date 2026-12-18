# dx-client

A shared, browser-safe client for DX's Web API (getdx.com) for Ben's apps: who the token is with their team, teams, snapshots and a snapshot's DXI scores, and any other method by name, with the token passed in, and a Benhäus credential adapter (`package.json` › `benhaus.credential`). README.md is the reference.

Built 2026-11-25 for Atlassian Hub (`D:/source/clients/atlassian-hub`, Ben's work dashboard; Ben is on the DX team at Atlassian, which acquired DX). BPM lists it on its own (every folder in `D:/source/packages` with a package.json is a package there).

## Brief

What was asked for: a shared `@btkulka/dx-client` the hub's DX tile can read Ben's team and its scores with, reusable by any of Ben's apps. Built the way twilio-client and notion-client are: dual ESM+CJS, http-kit its only dependency, browser-safe (no `node:*`, no `Buffer`), node:test tests against a fake fetch, a typed DxError with DX's code, a credential adapter (one field, `token`). Never call the real API with credentials to test.

## Build on the shared packages (BPM)

Ben's shared code lives in `D:/source/packages` (BPM in Benhäus; `benhaus list_packages` and `search_code` over MCP). This package depends on:

- `@btkulka/http-kit`: the fetch plumbing Ben's API clients share: FetchLike types and a default fetch, a typed HttpError, one request with a per-attempt timeout and AbortSignal that reads text first and parses JSON when it can, retries (429 waits Retry-After, 5xx and network errors back off, never an abort), an abortable sleep, UTF-8 safe base64, a Basic auth header and form encoding. Browser-safe. No runtime dependencies.

Rules:

- Before writing anything that could be shared, look in BPM first and use the package. Link one that isn't here yet with `"@btkulka/<name>": "file:../<name>"` and `npm install` (one install at a time here: the `.npm-lock` folder).
- Keep it free of app paths, settings and secrets: the app passes them in. Nothing here writes to DX; `call` can, if an app asks.
- Packages load from their `dist/`: run `npm run build` here after changing it.

## Icon

`icon.svg`: a gauge, cognac for Professional, from the Claude Design canvas https://claude.ai/artifact/UUkLNvNfU35iHBMMWtTax6 (the Atlassian Hub icons: the app and its four client packages). `benhaus.config.json` has `logos.dx-client` and a `libraries` row.

## State

`src/client.ts` (the client on http-kit's `request`: a GET with a query string, lists comma-separated, or a POST with JSON; an `ok: false` answer thrown even with a 200, never retried; `whoami`, `teams.list`/`info`/`findByMembers`, `snapshots.list`/`latest`/`dxiScores`, `call`; `dxAppUrl`), `src/errors.ts` (`DxError` with DX's `code` and `details`; `DxAuthError` for no token, 401, `not_authed`, `invalid_auth`, expired or revoked tokens; `isDxError`), `src/types.ts` (typed from DX's reference pages for `auth.whoami`, `teams.list`, `teams.info`, `teams.findByMembers`, `snapshots.list`, `snapshots.dxiScores`, read 2026-11-25), `src/credential.ts` (`DX_ENV`, `dxFromEnv`, `hasDxAuth`), tests beside each against `src/fake-fetch.test.ts` (18, all passing).

Not verified against the live API (no token used): which HTTP status `auth.whoami` and `teams.*` use for `invalid_auth` (undocumented; the score methods document 401 `not_authed`, 403 `not_authorized`, 400 `invalid_arguments`, 404 `not_found`); the order `snapshots.list` returns (undocumented, so `latest` sorts); whether a POST takes arrays for `Array<Text>` arguments (the GET's comma-separated form is the documented one, and the default); `teams.info`'s answer has no `id` or `name` in the docs' example. Benhäus's credential test can't fail a 200 with `ok: false` (it looks at the status only); hints that match `invalid_auth` and `not_authed` in the body say so instead.

Left out on purpose: the deprecated `snapshots.info`, the other score methods and breakdowns (through `call`), comments, catalog, scorecards, workflows, Data Studio, admin methods.
