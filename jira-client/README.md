# @btkulka/jira-client

Jira Cloud's REST API v3 for Ben's apps: a site, the Atlassian account email and an API token in, and the calls a dashboard makes:

- **who you are**: `myself`, which is also the cheap way to check the credentials;
- **how many**: `count`, the issues a JQL query matches (Jira's approximate count, the fast one);
- **which**: `search`, one page of issues for a JQL query, paged by token;
- **anything else**: `request`, any call under `/rest/api/3`;
- **links into Jira**: the issue search for a JQL query, one issue's page, the site's host from whatever was pasted.

Scoped API tokens only work through Atlassian's gateway (`api.atlassian.com/ex/jira/<cloudId>`), never the site's own address; the client finds that out by itself and goes there (see "Site or gateway" below), so an app takes either kind of token without asking which.

The credentials are passed in; the package never reads env or `.env` (`jiraFromEnv` reads the map an app hands it). It is built on [`@btkulka/http-kit`](../http-kit): a per-attempt timeout, the caller's `AbortSignal`, a 429 that waits out `Retry-After`, a 5xx or a dropped connection that backs off, and an abort or another 4xx never retried. Browser-safe: no `node:*` imports, no `Buffer` (Basic auth through http-kit's helper). ESM and CommonJS builds.

```json
"dependencies": { "@btkulka/jira-client": "file:../packages/jira-client" }
```

Build it first (`npm run build` here, or in the packages home); apps load `dist/`.

Icon: `icon.svg` is a ticket (notched, with a dotted tear line) on the Benhäus app-icon plate, in the Professional vertical's cognac, one of a family with bitbucket-client, github-client and dx-client. It was designed on the Claude Design canvas https://claude.ai/artifact/UUkLNvNfU35iHBMMWtTax6 with the Benhäus design system, shown there at 256, 88, 32 and 20. BPM draws it through `benhaus.config.json` (`logos` and the `libraries` row).

## The credential, from Benhäus

`package.json` declares the credential (`benhaus.credential`), so Benhäus offers **Jira** in Settings › Credentials › Add with these fields (each with its environment variable, which `JIRA_ENV` lists too):

| Field | Env | |
|---|---|---|
| `site` | `JIRA_SITE` | the host alone, `your-site.atlassian.net` (no `https://`, no path) |
| `email` | `JIRA_EMAIL` | the email you sign in to Atlassian with |
| `token` | `JIRA_API_TOKEN` | secret; an API token from [id.atlassian.com › Security › API tokens](https://id.atlassian.com/manage-profile/security/api-tokens), scoped or not |

Its Test is `GET https://{site}/rest/api/3/myself` with Basic auth `email:token` (200 means it works). It can only test an unscoped token: a scoped one gets a 401 on the site address whatever it is, which its 401 hint says, and works from the app all the same. Its hints name a refused sign-in (401) and a site with no Jira (404).

A scoped token needs `read:jira-work` (counts and searches) and `read:jira-user` (`myself`); in the classic scopes that's "View Jira issue data" and "View user profiles".

An app reads it with [`@btkulka/benhaus-client`](../benhaus-client)'s `loadCredential`, which falls back to the environment when Benhäus is closed. The field names are the client's option names, so the fields go straight in:

```ts
import { loadCredential } from "@btkulka/benhaus-client";
import { createJiraClient, JIRA_ENV } from "@btkulka/jira-client";

const cred = await loadCredential("jira/<app>", { app: "<app>", env: JIRA_ENV, required: ["site", "email", "token"] });
const jira = createJiraClient({ site: cred?.fields.site, email: cred?.fields.email, token: cred?.fields.token });
```

Without credentials the client still makes; every call then throws `JiraAuthError` (status 0) without a request, its message naming what's missing.

## API

```ts
import { createJiraClient, isJiraError, jiraIssuesUrl } from "@btkulka/jira-client";

const jira = createJiraClient({ site, email, token });

const me = await jira.myself();                                                  // accountId, displayName, avatarUrls…
const jql = "assignee = currentUser() AND statusCategory != Done";
const open = await jira.count(jql);                                              // 12
const href = jiraIssuesUrl(jira.site, jql);                                      // the tile's link

const { issues, nextPageToken, isLast } = await jira.search(`${jql} ORDER BY updated DESC`, {
  fields: ["summary", "status", "priority"],
  maxResults: 10,
});

try {
  await jira.count("project = NOPE");
} catch (err) {
  if (isJiraError(err, 400)) console.log(err.errorMessages); // ["The value 'NOPE' does not exist for the field 'project'."]
}
```

`createJiraClient(options)`

| Option | Default | |
|---|---|---|
| `site` | required | The host; a pasted address (`https://acme.atlassian.net/jira/software/…`) is cut down to it. Empty: every call throws `JiraAuthError` without a request. |
| `email`, `token` | required | Basic auth as `email:token`. |
| `route` | `"auto"` | `"auto"`, `"site"` or `"gateway"`: see below. |
| `cloudId` | | The site's cloudId when the app knows it, so the gateway needs no lookup. |
| `fetch` | global `fetch` | `(url, init) => Promise<{ ok, status, headers?, text() }>`. |
| `timeoutMs` | 15 000 | Per attempt. |
| `attempts` | 3 | In all, for a 429, a 5xx, a timeout or a dropped connection. `1` turns retries off. |
| `baseDelayMs` | 1 000 | The first backoff wait, doubled each retry; a 429's `Retry-After` replaces it. |

Calls (every call takes `{ signal }`; paths are under `/rest/api/3`):

| Call | Jira | |
|---|---|---|
| `myself()` | `GET /myself` | `accountId`, `accountType`, `active`, `displayName`, `emailAddress` (null when hidden), `avatarUrls` (`"16x16"` to `"48x48"`), `timeZone`, `locale`, `self`. |
| `count(jql)` | `POST /search/approximate-count` | A number. The JQL must be bounded (`assignee = currentUser()` is); a blank one is refused without a request, and an answer with no count is an error, never a 0. Recent changes can take a moment to show. |
| `search(jql, { fields?, maxResults?, nextPageToken? })` | `POST /search/jql` | `{ issues, nextPageToken?, isLast }`. Each issue is only its `id` unless `fields` names some (`["summary", "status"]`, `["*navigable"]`). No total: that's `count`. Pass `nextPageToken` back for the next page. Jira's default page is 50. |
| `request(method, path, body?)` | anything | `request("GET", "/project/search")`. JSON in and out. |

`jira.site` is the host every call names; `jira.route` is where calls go now (`"site"`, `"gateway"`, or undefined while "auto" hasn't found out).

The old `GET /rest/api/3/search` answers 410 since Atlassian retired it; this package never calls it.

Helpers: `jiraSiteHost(input)` (`"https://Foo.atlassian.net/jira/x"` → `"foo.atlassian.net"`, `""` for blank), `jiraIssuesUrl(site, jql)` (`https://<site>/issues/?jql=<encoded>`), `jiraIssueUrl(site, key)` (`https://<site>/browse/HUB-1`), `jiraCloudId(site, { fetch?, signal?, timeoutMs? })`, `jiraFromEnv(env)` (the credential's fields from an environment map, trimmed, blanks left out), `hasJiraAuth(fields)` (site, email and token all there), `missingJiraFields(fields)`, `JIRA_ENV`, `JIRA_GATEWAY_URL`.

## Site or gateway

An unscoped API token works on the site: `https://<site>/rest/api/3/…`. A scoped one ("Create API token with scopes") only works through the gateway, `https://api.atlassian.com/ex/jira/<cloudId>/rest/api/3/…`, still with Basic `email:token`; on the site it gets a 401, or a search that quietly finds nothing, which on a dashboard looks like a quiet day.

So with `route: "auto"` (the default), the first call asks the site who it is (`GET /myself`, which a scoped token can't pass, and which `myself()` itself is, so then it's one request). A 200 settles it: the site from then on. A 401 means a scoped token: the client looks up the site's cloudId (`GET https://<site>/_edge/tenant_info`, public, no credentials sent), and every call goes through the gateway. Calls made at once share one check and one lookup, and the answer is kept for the client's life; if the gateway refuses the token too, it's the token that's wrong, the gateway's 401 is thrown, and the next call checks again. When the cloudId lookup fails, the site's 401 is the error.

`route: "site"` or `"gateway"` skips the check (gateway still looks the cloudId up once unless `cloudId` is given).

## Errors

Every failure is a `JiraError` (an `HttpError` from http-kit, so `status`, `body`, `url`, `retryAfterMs` and `kind` are there). Its message is `Jira <status>: <what Jira said>` (its `errorMessages` and each field error joined with `; `, the gateway's `message`, or the first 200 characters of a body that isn't JSON), and it carries:

- `status`: the HTTP status, or 0 when no answer came (`kind` `timeout`, `network` or `aborted`) or there were no credentials;
- `errorMessages`: Jira's `errorMessages`, `[]` when it sent none;
- `errors`: Jira's field errors, `{ jql: "…" }`, `{}` when it sent none.

A 401, a 403 and missing credentials are a `JiraAuthError`. `isJiraError(err, 404)` checks the class and the status in one go.

## Left out

Only what a dashboard reads is here, plus `request` for the rest. Not covered: creating, editing or moving issues (through `request` they work, untyped), Jira Service Management and Jira Software's agile API (boards, sprints), webhooks, OAuth 2.0 (3LO) apps, and Jira Data Center or Server (Cloud only).

## Working on it

`npm run build` here (or in the packages home); `npm test` runs `src/*.test.ts` against a fake `fetch` (`src/fake-fetch.test.ts`), so nothing talks to Jira. Source imports use `.js` extensions; no `import.meta` or top-level `await` (the CommonJS build needs neither).

## Consumers

- **Atlassian Hub** (`D:/source/clients/atlassian-hub`, Ben's work dashboard): the Jira tile's assigned-issue count (next).
