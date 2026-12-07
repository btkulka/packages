import assert from "node:assert/strict";
import { test } from "node:test";
import { failure, fakeFetch, issue, ok, testClient, thread } from "./fake-fetch.test.js";
import { createGitHubClient, GitHubAuthError, GitHubError, isGitHubError, lastPage } from "./index.js";

const me = { login: "ben", id: 7, name: "Ben", avatar_url: "https://avatars.githubusercontent.com/u/7", html_url: "https://github.com/ben" };

test("every request: Bearer token, GitHub's JSON media type and API version; JSON only with a body", async () => {
  const { fetch, calls } = fakeFetch([ok(me), ok({ number: 1 }, undefined, 201)]);
  const gh = testClient(fetch);
  const u = await gh.user();
  assert.equal(u.login, "ben");
  assert.equal(calls[0]!.url, "https://api.github.com/user");
  assert.equal(calls[0]!.method, "GET");
  assert.equal(calls[0]!.headers.Authorization, "Bearer ghp_test");
  assert.equal(calls[0]!.headers.Accept, "application/vnd.github+json");
  assert.equal(calls[0]!.headers["X-GitHub-Api-Version"], "2022-11-28");
  assert.equal(calls[0]!.headers["Content-Type"], undefined);
  assert.equal(calls[0]!.headers["User-Agent"], undefined);
  assert.equal(calls[0]!.init.body, undefined);

  const made = await gh.request<{ number: number }>("post", "repos/acme/app/issues", { title: "Hi" });
  assert.equal(made.number, 1);
  assert.equal(calls[1]!.method, "POST");
  assert.equal(calls[1]!.pathname, "/repos/acme/app/issues");
  assert.equal(calls[1]!.headers["Content-Type"], "application/json");
  assert.deepEqual(calls[1]!.json, { title: "Hi" });
});

test("apiVersion, userAgent and a GitHub Enterprise baseUrl", async () => {
  const { fetch, calls } = fakeFetch([ok(me)]);
  await createGitHubClient({ token: " t ", fetch, baseUrl: "https://ghe.acme.test/api/v3/", apiVersion: "2026-03-10", userAgent: "atlassian-hub" }).user();
  assert.equal(calls[0]!.url, "https://ghe.acme.test/api/v3/user");
  assert.equal(calls[0]!.headers["X-GitHub-Api-Version"], "2026-03-10");
  assert.equal(calls[0]!.headers["User-Agent"], "atlassian-hub");
  assert.equal(calls[0]!.headers.Authorization, "Bearer t");
});

test("no token: GitHubAuthError (status 0) before any request", async () => {
  const { fetch, calls } = fakeFetch([ok()]);
  for (const token of ["", "  ", null, undefined]) {
    const err = await createGitHubClient({ token, fetch }).countIssues("is:pr").catch((e: unknown) => e);
    assert.ok(err instanceof GitHubAuthError && err instanceof GitHubError);
    assert.equal(err.status, 0);
    assert.match(err.message, /No GitHub token/);
  }
  assert.equal(calls.length, 0);
});

test("user() is kept after the first success; a failure isn't kept", async () => {
  const { fetch, calls } = fakeFetch([failure(502, "Bad Gateway"), ok(me)]);
  const gh = testClient(fetch, { attempts: 1 });
  await assert.rejects(gh.user(), GitHubError);
  const [a, b] = await Promise.all([gh.user(), gh.user()]);
  assert.equal(a.login, "ben");
  assert.equal(b, a);
  await gh.user();
  assert.equal(calls.length, 2);
});

test("searchIssues: q, per_page (1 to 100), page, sort and order; order only with a sort", async () => {
  const { fetch, calls } = fakeFetch([ok({ total_count: 2, incomplete_results: false, items: [issue(1), issue(2)] })]);
  const gh = testClient(fetch);
  const r = await gh.searchIssues(" is:pr is:open review-requested:@me ", { perPage: 500, page: 2, sort: "updated", order: "asc" });
  assert.equal(r.total_count, 2);
  assert.equal(r.items[1]!.number, 2);
  assert.equal(r.ssoOrganizations, undefined);
  assert.equal(calls[0]!.pathname, "/search/issues");
  assert.deepEqual(calls[0]!.query, { q: "is:pr is:open review-requested:@me", per_page: "100", page: "2", sort: "updated", order: "asc" });

  await gh.searchIssues("is:issue", { order: "asc", perPage: 0 });
  assert.deepEqual(calls[1]!.query, { q: "is:issue", per_page: "1" });

  const err = await gh.searchIssues("  ").catch((e: unknown) => e);
  assert.ok(err instanceof GitHubError);
  assert.match(err.message, /needs a query/);
  assert.equal(calls.length, 2);
});

test("searchIssues: an answer missing its fields still has them; SSO-hidden orgs come back as ssoOrganizations", async () => {
  const { fetch } = fakeFetch([ok({}), ok({ total_count: 3, incomplete_results: false, items: [] }, { "X-GitHub-SSO": "partial-results; organizations=21955855,20582480" })]);
  const gh = testClient(fetch);
  assert.deepEqual(await gh.searchIssues("is:pr"), { total_count: 0, incomplete_results: false, items: [] });
  const r = await gh.searchIssues("is:pr");
  assert.deepEqual(r.ssoOrganizations, [21955855, 20582480]);
});

test("countIssues: one item a page, the total and whether it's incomplete", async () => {
  const { fetch, calls } = fakeFetch([
    ok({ total_count: 42, incomplete_results: true, items: [issue(1)] }),
    ok({ total_count: 5, incomplete_results: false, items: [issue(1)] }, { "x-github-sso": "partial-results; organizations=99" }),
  ]);
  const gh = testClient(fetch);
  assert.deepEqual(await gh.countIssues("is:pr is:open author:@me"), { count: 42, incomplete: true });
  assert.deepEqual(calls[0]!.query, { q: "is:pr is:open author:@me", per_page: "1" });
  assert.deepEqual(await gh.countIssues("is:pr"), { count: 5, incomplete: false, ssoOrganizations: [99] });
});

test("notifications: all, participating, per_page (1 to 50), page, since and before", async () => {
  const { fetch, calls } = fakeFetch([ok([thread("1"), thread("2")], { "X-Poll-Interval": "60" }), ok({ not: "a list" })]);
  const gh = testClient(fetch);
  assert.equal(gh.pollIntervalSeconds, null);
  const list = await gh.notifications({ all: true, participating: true, perPage: 99, page: 3, since: new Date("2026-11-01T00:00:00Z"), before: "2026-11-25T00:00:00Z" });
  assert.deepEqual(list.map((n) => n.id), ["1", "2"]);
  assert.equal(calls[0]!.pathname, "/notifications");
  assert.deepEqual(calls[0]!.query, { all: "true", participating: "true", per_page: "50", page: "3", since: "2026-11-01T00:00:00.000Z", before: "2026-11-25T00:00:00Z" });
  assert.equal(gh.pollIntervalSeconds, 60);

  assert.deepEqual(await gh.notifications(), []);
  assert.deepEqual(calls[1]!.query, {});
});

test("lastPage: the page number in rel=\"last\", whatever order the links come in", () => {
  const link =
    '<https://api.github.com/notifications?per_page=1&page=2>; rel="next", <https://api.github.com/notifications?per_page=1&page=37>; rel="last"';
  assert.equal(lastPage(link), 37);
  assert.equal(lastPage('<https://api.github.com/notifications?page=5&per_page=1>; rel="last", <https://x?page=2>; rel="next"'), 5);
  assert.equal(lastPage('<https://api.github.com/notifications?page=1>; rel="prev"'), undefined);
  assert.equal(lastPage(null), undefined);
  assert.equal(lastPage(""), undefined);
});

test("unreadNotificationCount: one a page and the last page's number; no Link header means the items there are all there is", async () => {
  const link = '<https://api.github.com/notifications?per_page=1&page=2>; rel="next", <https://api.github.com/notifications?per_page=1&page=12>; rel="last"';
  const { fetch, calls } = fakeFetch([ok([thread("1")], { Link: link }), ok([thread("1")]), ok([])]);
  const gh = testClient(fetch);
  assert.equal(await gh.unreadNotificationCount(), 12);
  assert.deepEqual(calls[0]!.query, { per_page: "1" });
  assert.equal(calls[0]!.headers["If-Modified-Since"], undefined);
  assert.equal(await gh.unreadNotificationCount({ participating: true }), 1);
  assert.deepEqual(calls[1]!.query, { participating: "true", per_page: "1" });
  assert.equal(await gh.unreadNotificationCount(), 0);
});

test("unreadNotificationCount asks again with If-Modified-Since, a 304 gives the last count; fresh skips it; each participating kept apart", async () => {
  const lm = "Tue, 24 Nov 2026 10:00:00 GMT";
  const link = '<https://api.github.com/notifications?per_page=1&page=7>; rel="last"';
  const { fetch, calls } = fakeFetch([
    ok([thread("1")], { Link: link, "Last-Modified": lm, "X-Poll-Interval": "60" }),
    { status: 304, headers: { "X-Poll-Interval": "120" } },
    ok([thread("1")], { "Last-Modified": "Tue, 24 Nov 2026 11:00:00 GMT" }),
    ok([thread("1")], { Link: '<https://api.github.com/notifications?per_page=1&page=3>; rel="last"', "Last-Modified": "Tue, 24 Nov 2026 12:00:00 GMT" }),
  ]);
  const gh = testClient(fetch);
  assert.equal(await gh.unreadNotificationCount(), 7);
  assert.equal(await gh.unreadNotificationCount(), 7);
  assert.equal(calls[1]!.headers["If-Modified-Since"], lm);
  assert.equal(gh.pollIntervalSeconds, 120);

  assert.equal(await gh.unreadNotificationCount({ participating: true }), 1);
  assert.equal(calls[2]!.headers["If-Modified-Since"], undefined);

  assert.equal(await gh.unreadNotificationCount({ fresh: true }), 3);
  assert.equal(calls[3]!.headers["If-Modified-Since"], undefined);
  assert.equal(calls.length, 4);
});

test("a 403 on notifications: GitHubAuthError saying a classic token is needed", async () => {
  const { fetch, calls } = fakeFetch([failure(403, "Resource not accessible by personal access token")]);
  const err = await testClient(fetch).unreadNotificationCount().catch((e: unknown) => e);
  assert.ok(err instanceof GitHubAuthError);
  assert.equal(err.status, 403);
  assert.equal(err.rateLimited, false);
  assert.match(err.message, /classic personal access token/);
  assert.match(err.message, /Resource not accessible by personal access token/);
  assert.equal(err.githubMessage, "Resource not accessible by personal access token");
  assert.equal(calls.length, 1);
});

test("a 403 for SAML SSO: GitHubAuthError with the address that authorizes the token", async () => {
  const sso = "https://github.com/orgs/acme/sso?authorization_request=abc";
  const { fetch } = fakeFetch([failure(403, "Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.", { "X-GitHub-SSO": `required; url=${sso}` })]);
  const err = await testClient(fetch).request("GET", "/repos/acme/app").catch((e: unknown) => e);
  assert.ok(err instanceof GitHubAuthError);
  assert.equal(err.ssoUrl, sso);
  assert.match(err.message, /SAML enforcement/);
  assert.ok(err.message.includes(sso));
});

test("401: GitHubAuthError, never retried; message `GitHub 401: …` with the documentation link", async () => {
  const { fetch, calls } = fakeFetch([failure(401, "Bad credentials")]);
  const err = await testClient(fetch).user().catch((e: unknown) => e);
  assert.ok(err instanceof GitHubAuthError);
  assert.equal(err.name, "GitHubAuthError");
  assert.equal(err.message, "GitHub 401: Bad credentials");
  assert.equal(err.documentationUrl, "https://docs.github.com/rest");
  assert.equal(err.url, "https://api.github.com/user");
  assert.ok(isGitHubError(err, 401));
  assert.ok(!isGitHubError(err, 403));
  assert.ok(!isGitHubError(new Error("x")));
  assert.equal(calls.length, 1);
});

test("a primary rate limit (403, none left): rateLimited, retryAfterMs until the reset, never retried", async () => {
  const reset = Math.floor(Date.now() / 1000) + 600;
  const { fetch, calls } = fakeFetch([failure(403, "API rate limit exceeded for user ID 7.", { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) })]);
  const err = await testClient(fetch).countIssues("is:pr").catch((e: unknown) => e);
  assert.ok(err instanceof GitHubError && !(err instanceof GitHubAuthError));
  assert.equal(err.rateLimited, true);
  assert.ok(err.retryAfterMs! > 590_000 && err.retryAfterMs! <= 600_000, String(err.retryAfterMs));
  assert.equal(calls.length, 1);
});

test("a secondary rate limit (403 or 429 with Retry-After): rateLimited, retryAfterMs from the header, never retried", async () => {
  const { fetch, calls } = fakeFetch([
    failure(403, "You have exceeded a secondary rate limit.", { "retry-after": "60" }),
    failure(429, "Too many requests", { "Retry-After": "30" }),
  ]);
  const gh = testClient(fetch);
  const a = await gh.searchIssues("is:pr").catch((e: unknown) => e);
  assert.ok(a instanceof GitHubError);
  assert.equal(a.rateLimited, true);
  assert.equal(a.retryAfterMs, 60_000);
  const b = await gh.searchIssues("is:pr").catch((e: unknown) => e);
  assert.ok(b instanceof GitHubError);
  assert.equal(b.status, 429);
  assert.equal(b.rateLimited, true);
  assert.equal(b.retryAfterMs, 30_000);
  assert.equal(calls.length, 2);
});

test("a 422: GitHub's errors list; a plain 403 or 404 is a GitHubError, not an auth one", async () => {
  const { fetch } = fakeFetch([
    failure(422, "Validation Failed", undefined, { errors: [{ resource: "Search", field: "q", code: "invalid", message: "The listed users cannot be searched" }] }),
    failure(403, "Must have admin rights to Repository."),
    failure(404, "Not Found"),
  ]);
  const gh = testClient(fetch);
  const a = await gh.searchIssues("is:pr author:nobody-at-all").catch((e: unknown) => e);
  assert.ok(a instanceof GitHubError);
  assert.equal(a.status, 422);
  assert.equal(a.message, "GitHub 422: Validation Failed");
  assert.equal(a.errors[0]!.field, "q");
  const b = await gh.request("DELETE", "/repos/acme/app").catch((e: unknown) => e);
  assert.ok(b instanceof GitHubError && !(b instanceof GitHubAuthError));
  assert.equal(b.rateLimited, false);
  const c = await gh.request("GET", "/repos/acme/nope").catch((e: unknown) => e);
  assert.ok(isGitHubError(c, 404));
});

test("a 5xx is retried up to `attempts`; an error body that isn't JSON gives its first 200 characters", async () => {
  const { fetch, calls } = fakeFetch([failure(502, "Server Error"), ok(me)]);
  assert.equal((await testClient(fetch).user()).login, "ben");
  assert.equal(calls.length, 2);

  const { fetch: f2, calls: c2 } = fakeFetch([{ status: 503, body: `<html>${"x".repeat(300)}</html>` }]);
  const err = await testClient(f2, { attempts: 2 }).user().catch((e: unknown) => e);
  assert.ok(err instanceof GitHubError);
  assert.equal(err.status, 503);
  assert.equal(err.message, `GitHub 503: <html>${"x".repeat(194)}`);
  assert.equal(c2.length, 2);
});

test("no answer: a GitHubError of kind network or timeout, status 0", async () => {
  const { fetch, calls } = fakeFetch([new TypeError("fetch failed")]);
  const err = await testClient(fetch, { attempts: 2 }).user().catch((e: unknown) => e);
  assert.ok(err instanceof GitHubError);
  assert.equal(err.kind, "network");
  assert.equal(err.status, 0);
  assert.match(err.message, /^GitHub GET \/user to api\.github\.com failed: fetch failed/);
  assert.equal(calls.length, 2);

  const hang = (_url: string, init?: { signal?: AbortSignal }) =>
    new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  const t = await testClient(hang, { timeoutMs: 20, attempts: 1 }).user().catch((e: unknown) => e);
  assert.ok(t instanceof GitHubError);
  assert.equal(t.kind, "timeout");
  assert.match(t.message, /timed out after 20ms/);
});

test("the caller's AbortSignal stops a call, and it isn't retried", async () => {
  const ac = new AbortController();
  ac.abort();
  const { fetch, calls } = fakeFetch([ok()]);
  const err = await testClient(fetch).notifications({ signal: ac.signal }).catch((e: unknown) => e);
  assert.ok(err instanceof GitHubError);
  assert.equal(err.kind, "aborted");
  assert.equal(calls.length, 0);
});

test("request: a whole address under baseUrl is called as it is; one on another host isn't, so the token stays home", async () => {
  const { fetch, calls } = fakeFetch([ok([])]);
  const gh = testClient(fetch);
  await gh.request("GET", "https://api.github.com/notifications?per_page=1&page=2");
  assert.equal(calls[0]!.url, "https://api.github.com/notifications?per_page=1&page=2");
  const err = await gh.request("GET", "https://evil.test/steal").catch((e: unknown) => e);
  assert.ok(err instanceof GitHubError);
  assert.match(err.message, /isn't under https:\/\/api\.github\.com/);
  assert.equal(calls.length, 1);
});
