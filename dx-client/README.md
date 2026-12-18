# @btkulka/dx-client

DX's Web API ([getdx.com](https://getdx.com), the developer experience platform Atlassian acquired) for Ben's apps: a personal access token in, and the methods a dashboard reads:

- **who the token is**: `whoami()`, with the account, the user and their team (its lead and contributors);
- **teams**: the list, one team, and the team a set of people make;
- **snapshots** (DX's survey runs): the list, the newest completed one, and a snapshot's **DXI score** with its drivers and benchmarks;
- **any other method by name**: `call("snapshots.driverScores", { … })`.

The token is passed in; the package never reads env or `.env` (`dxFromEnv` reads the map an app hands it). DX's API is RPC style, `https://api.getdx.com/<family>.<method>`, a GET with a query string or a POST with JSON, and every answer carries `ok`. DX can say no with a 200, so an `ok: false` is a failure whatever the status. It is built on [`@btkulka/http-kit`](../http-kit): a per-attempt timeout, the caller's `AbortSignal`, a 429 that waits out `Retry-After` (DX allows 1 000 requests a minute per account), and a 5xx or a dropped connection that backs off. An abort or any other refusal is never retried. Browser-safe: no `node:*` imports, no `Buffer`. ESM and CommonJS builds.

```json
"dependencies": { "@btkulka/dx-client": "file:../packages/dx-client" }
```

Build it first (`npm run build` here, or in the packages home); apps load `dist/`.

Icon: `icon.svg` is a gauge (a dial lit about two-thirds, with its needle) on the Benhäus app-icon plate, in the Professional vertical's cognac, one of a family with jira-client, bitbucket-client and github-client. It was designed on the Claude Design canvas https://claude.ai/artifact/UUkLNvNfU35iHBMMWtTax6 with the Benhäus design system, shown there at 256, 88, 32 and 20. BPM draws it through `benhaus.config.json` (`logos` and the `libraries` row).

## The credential, from Benhäus

`package.json` declares the credential (`benhaus.credential`), so Benhäus offers **DX** in Settings › Credentials › Add:

| Field | Env | |
|---|---|---|
| `token` | `DX_API_TOKEN` | secret; a personal access token |

**Making the token**: in DX, the avatar (top right) › **Settings** › **Personal access tokens** › **Add personal access token**. Any user can make one, with the scopes their role allows ([the docs](https://docs.getdx.com/personal-access-tokens/)). Tick **`snapshots:read`**: it covers teams, snapshots and every score method. `auth.whoami` needs no scope. Pick an expiry, or none: DX tokens can't be extended, so when one runs out, make a new one and paste it here.

Its Test is `GET https://api.getdx.com/auth.whoami` with `Authorization: Bearer {token}`. A 401 fails it, with a hint. **Benhäus decides a test by the HTTP status alone.** DX's reference doesn't say which status `auth.whoami` uses for `invalid_auth` (the score methods say 401 for `not_authed`). If it answers a bad token with a 200 and `{"ok":false,"error":"invalid_auth"}`, the test shows **Works**, followed by a hint that matched `invalid_auth` (or `not_authed`) in the body and says the token was refused. A Works with no hint after it is a token that works. Checked against Benhäus's own `runAdapterTest`, 2026-11-25. Benhäus can't check a JSON field yet: the test has `expect` (statuses) and hints that match body text, nothing that turns a 200 into a failure.

An app reads it with [`@btkulka/benhaus-client`](../benhaus-client)'s `loadCredential`, which falls back to the environment when Benhäus is closed. The field name is the client's option name, so it goes straight in:

```ts
import { loadCredential } from "@btkulka/benhaus-client";
import { createDxClient, DX_ENV } from "@btkulka/dx-client";

const cred = await loadCredential("dx/<app>", { app: "<app>", env: DX_ENV, required: ["token"] });
const dx = createDxClient({ token: cred?.fields.token });
```

Without a token the client still makes; every call then throws `DxAuthError` (status 0, code `missing_token`) without a request.

## API

```ts
import { createDxClient, dxAppUrl, isDxError } from "@btkulka/dx-client";

const dx = createDxClient({ token });

const me = await dx.whoami();                        // me.user, me.team (id, name, lead, contributors)
const snap = await dx.snapshots.latest();            // the newest completed snapshot, or undefined
if (snap && me.team) {
  const r = await dx.snapshots.dxiScores({ snapshotId: snap.id, teamIds: [me.team.id] });
  const dxi = r.results[0]?.hidden ? null : r.results[0]?.score ?? null;   // the team's DXI score
  const drivers = r.results[0]?.drivers ?? [];                                 // each with score and benchmark
}

try {
  await dx.teams.list();
} catch (err) {
  if (isDxError(err, "not_authorized")) { /* the token lacks snapshots:read */ }
}

const href = dxAppUrl("/teams");                     // https://app.getdx.com/teams
```

DX's own field names stay as DX writes them in what comes back (`scheduled_for`, `is_five_point_scale`, `p_75`), so its [reference](https://docs.getdx.com/webapi/overview/) reads straight across; this package's options are camelCase and become DX's arguments (`snapshotId` → `snapshot_id`, `teamIds` → `team_ids`, comma-separated).

`createDxClient(options)`

| Option | Default | |
|---|---|---|
| `token` | required | Empty: every call throws `DxAuthError` without a request. |
| `fetch` | global `fetch` | `(url, init) => Promise<{ ok, status, headers?, text() }>`. |
| `baseUrl` | `https://api.getdx.com` | |
| `timeoutMs` | 15 000 | Per attempt. |
| `attempts` | 3 | In all, for a 429, a 5xx, a timeout or a dropped connection. |
| `baseDelayMs` | 1 000 | The first backoff wait, doubled each retry; a 429's `Retry-After` replaces it. |

Calls (each takes `{ signal }`):

| Call | DX | |
|---|---|---|
| `whoami()` | `auth.whoami` | `{ auth_token_type, account: { name }, user, team }`. A personal token gives `user` (`id`, `name`, `email`) and `team` (`id`, `name`, `lead`, `contributors`), or `team: null` for someone on no team. An organization token (`account_web_api_token`) gives `user: null, team: null`. No scope needed. |
| `teams.list()` | `teams.list` | Every team: `id`, `name`, `parent_id`, `manager_id`, `ancestors` (ids, from the top), `parent` (true when teams sit under it), `last_changed_at`, `contributors` (a count), `reference_id`. |
| `teams.info({ teamId } \| { referenceId })` | `teams.info` | One team: `lead` (`id`, `name`, `email`, `avatar`, `github_username`, `developer`, `tz`) and `contributors`. Neither id is refused before a request. |
| `teams.findByMembers(emails)` | `teams.findByMembers` | The team these people (and, optionally, their manager) make: `id`, `name`, `members`, `manager`. Emails go comma-separated; none is refused. DX answers `team_not_found` or `no_users_found` when it can't. |
| `snapshots.list()` | `snapshots.list` | Every snapshot (`id`, `account_id`, `scheduled_for` `YYYY-MM-DD`, `completed_at`, `completed_count`, `total_count`, `last_result_change_at`, `deleted_at`), in the order DX gives, which it doesn't promise. |
| `snapshots.latest()` | `snapshots.list` | The newest snapshot with a `completed_at` and no `deleted_at`, by `scheduled_for` then `completed_at`; undefined when there's none. |
| `snapshots.dxiScores({ snapshotId, teamIds?, snapshotTeamIds?, groupIds?, branchIds?, attributeIds? })` | `snapshots.dxiScores` | A completed snapshot's DXI score. Team filters include the teams under them. See below. |
| `call(method, params?, { post? })` | any | DX's whole answer, `ok` included. A GET with a query string by default: a list becomes comma-separated, a Date ISO 8601, null and undefined are left out. `post: true` sends the params as JSON, as they are. |

`teams.*`, `snapshots.*` and every score method need the `snapshots:read` scope.

### The DXI score

`snapshots.dxiScores` answers `DxDxiScores`:

```ts
{
  ok: true,
  filters: {                                   // what it was filtered by, echoed back
    snapshot: { id, scheduled_for, completed_at, completed_count, total_count },
    teams, snapshot_teams, groups, branches,   // [{ id, name }]
    attribute_groups,
  },
  results: [{
    is_five_point_scale: boolean,
    score: number | null,                      // ← the DXI score for the selection
    hidden: boolean,                           // too few answers: every score here is null
    drivers: [{ id, name, prompt, target_role: "dev" | "nondev" | "all",
                score: number | null,
                benchmark: { name, p_50, p_75, p_90, year } | null }],
  }],
}
```

The number is `results[0].score`, null when `results[0].hidden` (fewer answers than the account's minimum). Each driver's `score` sits beside its industry `benchmark`. DX's errors here: `not_authed` (401), `not_authorized` (403, no `snapshots:read`), `invalid_arguments` (400, with `error_details` naming the argument; a team that isn't in the snapshot, say), `not_found` (404: an unknown, deleted or unfinished snapshot).

Other score methods are reachable through `call`: `snapshots.driverScores`, `snapshots.workflowScores`, `snapshots.impactScores`, and each one's `.breakdown` (which adds a required `dimension_type`: `snapshotTeam`, `group` or `attribute`).

Helpers: `dxAppUrl(path?)` (DX's web app: `https://app.getdx.com`, or a page of it such as `/teams` or `/snapshot_status`; DX documents no address for one team or one snapshot), `dxFromEnv(env)` (the token from `DX_API_TOKEN`, trimmed), `hasDxAuth(fields)`, `DX_ENV`, `DX_API_URL`, `DX_APP_URL`.

## Errors

Every failure is a `DxError` (an `HttpError` from http-kit, so `status`, `body`, `url`, `retryAfterMs` and `kind` are there). Its message is `DX <method> failed (<status> <code>): <what it means>`, and it carries:

- `status`: the HTTP status: 200 when DX answered `ok: false` with a 200, 0 when no answer came or there was no token;
- `code`: DX's `error` (`invalid_auth`, `not_authed`, `not_authorized`, `invalid_arguments`, `not_found`, `team_not_found`…), or this package's `missing_token`, `timeout`, `network`, `aborted`; null when DX said nothing usable;
- `details`: DX's `error_details`, as it sent them.

A 401, `not_authed`, `invalid_auth`, `token_expired`, `token_revoked`, `account_inactive` and a missing token are a `DxAuthError`. `not_authorized` (the token lacks the method's scope) is a plain `DxError`, since a token with the right scope is the fix, not a new sign-in. `isDxError(err, "not_found")` checks the class and the code in one go.

## Left out

Only what Atlassian Hub needs now, plus `call` for the rest. Not covered with their own functions: the deprecated `snapshots.info`, the driver, workflow and impact scores and every `.breakdown`, comments, the catalog, scorecards, workflows, Data Studio queries (with their 202/409/410 answers), and every admin method.

## Working on it

`npm run build` here (or in the packages home); `npm test` runs `src/*.test.ts` against a fake `fetch` (`src/fake-fetch.test.ts`), so nothing talks to DX. Source imports use `.js` extensions; no `import.meta` or top-level `await` (the CommonJS build needs neither). The types in `src/types.ts` are from DX's reference pages, read 2026-11-25.

## Consumers

- **Atlassian Hub** (`D:/source/clients/atlassian-hub`), next: the DX tile, with Ben's team from `whoami` and its DXI score from the latest snapshot.
