import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_ID, GATEWAY_API, ME, SITE, SITE_API, failure, fakeFetch, ok, refused, testClient, type FakeCall, type Reply } from "./fake-fetch.test.js";
import { createJiraClient, isJiraError, JiraAuthError, JiraError } from "./index.js";

const basic = (user: string, pass: string) => `Basic ${btoa(`${user}:${pass}`)}`;

test("every call signs in with Basic auth (email and token), asks for JSON, and sends JSON only with a body", async () => {
  const { fetch, calls } = fakeFetch([ok(ME), ok({ count: 7 })]);
  const jira = testClient(fetch);
  const me = await jira.myself();
  assert.equal(me.displayName, "Ben Kulka");
  assert.equal(calls[0]!.url, `${SITE_API}/myself`);
  assert.equal(calls[0]!.method, "GET");
  assert.equal(calls[0]!.headers.Authorization, basic("ben@example.com", "tok"));
  assert.equal(calls[0]!.headers.Accept, "application/json");
  assert.equal(calls[0]!.headers["Content-Type"], undefined);
  assert.equal(calls[0]!.init.body, undefined);

  await jira.count("assignee = currentUser()");
  assert.equal(calls[1]!.headers["Content-Type"], "application/json");
  assert.equal(jira.site, SITE);
});

test("the site is cut down to its host, and the email and token are trimmed", async () => {
  const { fetch, calls } = fakeFetch([ok(ME)]);
  const jira = testClient(fetch, { site: " https://Acme.Atlassian.net/jira/software/projects/X/boards/1 ", email: " ben@example.com ", token: " tok\n" });
  assert.equal(jira.site, SITE);
  await jira.myself();
  assert.equal(calls[0]!.url, `${SITE_API}/myself`);
  assert.equal(calls[0]!.headers.Authorization, basic("ben@example.com", "tok"));
});

test("no credentials: JiraAuthError naming what's missing, status 0, before any request", async () => {
  const { fetch, calls } = fakeFetch([ok()]);
  const cases: [Partial<Parameters<typeof createJiraClient>[0]>, RegExp][] = [
    [{ site: "  " }, /site is missing/],
    [{ email: "" }, /email is missing/],
    [{ token: undefined }, /token is missing/],
    [{ site: null, email: null, token: null }, /site, email, token are missing/],
  ];
  for (const [opts, words] of cases) {
    for (const route of ["auto", "site", "gateway"] as const) {
      const jira = createJiraClient({ site: SITE, email: "ben@example.com", token: "tok", fetch, route, ...opts });
      for (const run of [() => jira.myself(), () => jira.count("assignee = currentUser()"), () => jira.request("GET", "/project")]) {
        const err = await run().catch((e: unknown) => e);
        assert.ok(err instanceof JiraAuthError && err instanceof JiraError);
        assert.equal(err.status, 0);
        assert.match(err.message, /^No Jira credentials/);
        assert.match(err.message, words);
      }
    }
  }
  assert.equal(calls.length, 0);
});

test("count: POST /search/approximate-count with the JQL, Jira's count back", async () => {
  const { fetch, calls } = fakeFetch([ok({ count: 12 }), ok({ count: 0 })]);
  const jira = testClient(fetch);
  assert.equal(await jira.count("assignee = currentUser() AND statusCategory != Done"), 12);
  assert.equal(calls[0]!.method, "POST");
  assert.equal(calls[0]!.url, `${SITE_API}/search/approximate-count`);
  assert.deepEqual(calls[0]!.json, { jql: "assignee = currentUser() AND statusCategory != Done" });
  assert.equal(await jira.count("assignee = currentUser()"), 0);
});

test("count: no JQL is refused without a request; an answer without a count is an error, not a zero", async () => {
  const { fetch, calls } = fakeFetch([ok({})]);
  const jira = testClient(fetch);
  for (const jql of ["", "   "]) {
    const err = await jira.count(jql).catch((e: unknown) => e);
    assert.ok(err instanceof JiraError && !(err instanceof JiraAuthError));
    assert.match(err.message, /count needs a JQL query/);
  }
  assert.equal(calls.length, 0);
  const err = await jira.count("assignee = currentUser()").catch((e: unknown) => e);
  assert.ok(err instanceof JiraError);
  assert.match(err.message, /had no count/);
});

test("search: POST /search/jql with the JQL, fields, maxResults and nextPageToken; issues, the next token and isLast back", async () => {
  const page = { issues: [{ id: "10001", key: "HUB-1", fields: { summary: "First" } }], nextPageToken: "tok2", isLast: false };
  const { fetch, calls } = fakeFetch([ok(page), ok({ issues: [{ id: "10002" }], isLast: true })]);
  const jira = testClient(fetch);
  const first = await jira.search("assignee = currentUser() ORDER BY updated DESC", { fields: ["summary", "status"], maxResults: 25.7 });
  assert.equal(calls[0]!.method, "POST");
  assert.equal(calls[0]!.url, `${SITE_API}/search/jql`);
  assert.deepEqual(calls[0]!.json, { jql: "assignee = currentUser() ORDER BY updated DESC", maxResults: 25, fields: ["summary", "status"] });
  assert.deepEqual(first, page);
  assert.equal(first.issues[0]!.fields?.summary, "First");

  const second = await jira.search("assignee = currentUser()", { nextPageToken: "tok2" });
  assert.deepEqual(calls[1]!.json, { jql: "assignee = currentUser()", nextPageToken: "tok2" });
  assert.deepEqual(second, { issues: [{ id: "10002" }], isLast: true });
});

test("search: what Jira leaves out comes back filled in (no issues: []; no isLast: last when there's no next token)", async () => {
  const { fetch } = fakeFetch([ok({}), ok({ issues: [], nextPageToken: "n" }), ok({ issues: [], nextPageToken: null })]);
  const jira = testClient(fetch);
  assert.deepEqual(await jira.search("project = HUB"), { issues: [], isLast: true });
  assert.deepEqual(await jira.search("project = HUB"), { issues: [], nextPageToken: "n", isLast: false });
  assert.deepEqual(await jira.search("project = HUB"), { issues: [], isLast: true });
  const err = await jira.search(" ").catch((e: unknown) => e);
  assert.ok(err instanceof JiraError);
  assert.match(err.message, /search needs a JQL query/);
});

test("request: any call under /rest/api/3, with or without the leading slash", async () => {
  const { fetch, calls } = fakeFetch([ok({ values: [] }), ok({ id: "1" }, 201)]);
  const jira = testClient(fetch);
  assert.deepEqual(await jira.request("get", "project/search?maxResults=1"), { values: [] });
  assert.equal(calls[0]!.method, "GET");
  assert.equal(calls[0]!.url, `${SITE_API}/project/search?maxResults=1`);
  assert.deepEqual(await jira.request<{ id: string }>("POST", "/issue", { fields: { summary: "x" } }), { id: "1" });
  assert.deepEqual(calls[1]!.json, { fields: { summary: "x" } });
});

/** Answers like Jira does for a scoped token: a 401 on the site, the cloudId from tenant_info, everything on the gateway. */
const scoped = (gateway: (c: FakeCall) => Reply = (c) => (c.pathname.endsWith("/myself") ? ok(ME) : ok({ count: 3 }))) => (c: FakeCall): Reply => {
  if (c.host === SITE && c.pathname === "/_edge/tenant_info") return ok({ cloudId: CLOUD_ID });
  if (c.host === SITE) return refused;
  if (c.host === "api.atlassian.com") return gateway(c);
  return { status: 599 };
};

test("auto, unscoped token: the first call checks /myself on the site, then every call goes to the site", async () => {
  const { fetch, calls } = fakeFetch((c) => (c.pathname.endsWith("/myself") ? ok(ME) : ok({ count: 5 })));
  const jira = testClient(fetch, { route: "auto" });
  assert.equal(jira.route, undefined);
  assert.equal(await jira.count("assignee = currentUser()"), 5);
  assert.deepEqual(calls.map((c) => c.url), [`${SITE_API}/myself`, `${SITE_API}/search/approximate-count`]);
  assert.equal(jira.route, "site");
  await jira.count("assignee = currentUser()");
  assert.equal(calls.length, 3);
  assert.equal(calls[2]!.url, `${SITE_API}/search/approximate-count`);
});

test("auto: myself first is the check itself, one request", async () => {
  const { fetch, calls } = fakeFetch([ok(ME)]);
  const jira = testClient(fetch, { route: "auto" });
  assert.equal((await jira.myself()).accountId, ME.accountId);
  assert.equal(calls.length, 1);
  assert.equal(jira.route, "site");
  await jira.myself();
  assert.equal(calls.length, 2);
});

test("auto, scoped token: a 401 on the site, the cloudId looked up without credentials, then the gateway, remembered", async () => {
  const { fetch, calls } = fakeFetch(scoped());
  const jira = testClient(fetch, { route: "auto" });
  assert.equal(await jira.count("assignee = currentUser()"), 3);
  assert.deepEqual(calls.map((c) => c.url), [`${SITE_API}/myself`, `https://${SITE}/_edge/tenant_info`, `${GATEWAY_API}/search/approximate-count`]);
  assert.equal(calls[1]!.headers.Authorization, undefined);
  assert.equal(calls[2]!.headers.Authorization, basic("ben@example.com", "tok"));
  assert.equal(jira.route, "gateway");

  assert.equal((await jira.myself()).displayName, "Ben Kulka");
  assert.equal(calls.length, 4);
  assert.equal(calls[3]!.url, `${GATEWAY_API}/myself`);
});

test("auto: calls made at once share one check and one cloudId lookup", async () => {
  const { fetch, calls } = fakeFetch(scoped());
  const jira = testClient(fetch, { route: "auto" });
  const counts = await Promise.all([jira.count("a = 1"), jira.count("b = 2"), jira.myself()]);
  assert.deepEqual(counts.slice(0, 2), [3, 3]);
  assert.equal(calls.filter((c) => c.host === SITE && c.pathname.endsWith("/myself")).length, 1);
  assert.equal(calls.filter((c) => c.pathname === "/_edge/tenant_info").length, 1);
  assert.equal(calls.filter((c) => c.host === "api.atlassian.com").length, 3);
});

test("auto with a cloudId given: no lookup", async () => {
  const { fetch, calls } = fakeFetch(scoped());
  const jira = testClient(fetch, { route: "auto", cloudId: CLOUD_ID });
  await jira.count("assignee = currentUser()");
  assert.deepEqual(calls.map((c) => c.url), [`${SITE_API}/myself`, `${GATEWAY_API}/search/approximate-count`]);
});

test("auto: a 401 the cloudId can't get past is the site's 401", async () => {
  const { fetch, calls } = fakeFetch((c) => (c.pathname === "/_edge/tenant_info" ? { status: 404, body: "Not found" } : refused));
  const jira = testClient(fetch, { route: "auto" });
  const err = await jira.count("assignee = currentUser()").catch((e: unknown) => e);
  assert.ok(err instanceof JiraAuthError);
  assert.equal(err.status, 401);
  assert.equal(err.message, "Jira 401: Client must be authenticated to access this resource.");
  assert.equal(err.url, `${SITE_API}/myself`);
  assert.equal(calls.length, 2);
  assert.equal(jira.route, undefined);
});

test("auto: refused on the gateway too is the gateway's 401, and nothing is remembered", async () => {
  const gatewayRefuses = scoped(() => ({ status: 401, body: { code: 401, message: "Unauthorized; scope does not match" } }));
  const { fetch, calls } = fakeFetch(gatewayRefuses);
  const jira = testClient(fetch, { route: "auto" });
  const err = await jira.count("assignee = currentUser()").catch((e: unknown) => e);
  assert.ok(err instanceof JiraAuthError);
  assert.equal(err.message, "Jira 401: Unauthorized; scope does not match");
  assert.equal(err.url, `${GATEWAY_API}/search/approximate-count`);
  assert.equal(jira.route, undefined);
  // The next call checks again, but the cloudId is known by now.
  await jira.count("assignee = currentUser()").catch(() => undefined);
  assert.equal(calls.filter((c) => c.pathname === "/_edge/tenant_info").length, 1);
  assert.equal(calls.filter((c) => c.host === SITE && c.pathname.endsWith("/myself")).length, 2);
});

test("auto: the check failing some other way is thrown as it is, and checked again next time", async () => {
  const { fetch, calls } = fakeFetch([failure(500, ["Internal"]), ok(ME), ok({ count: 1 })]);
  const jira = testClient(fetch, { route: "auto", attempts: 1 });
  const err = await jira.count("assignee = currentUser()").catch((e: unknown) => e);
  assert.ok(err instanceof JiraError && !(err instanceof JiraAuthError));
  assert.equal(err.status, 500);
  assert.equal(await jira.count("assignee = currentUser()"), 1);
  assert.equal(calls.length, 3);
  assert.equal(jira.route, "site");
});

test("route site: a 401 is thrown, no gateway; route gateway: straight there", async () => {
  const { fetch, calls } = fakeFetch(scoped());
  const err = await testClient(fetch, { route: "site" }).count("assignee = currentUser()").catch((e: unknown) => e);
  assert.ok(err instanceof JiraAuthError);
  assert.equal(calls.length, 1);

  const gw = testClient(fetch, { route: "gateway" });
  assert.equal(gw.route, "gateway");
  assert.equal(await gw.count("assignee = currentUser()"), 3);
  assert.deepEqual(calls.slice(1).map((c) => c.url), [`https://${SITE}/_edge/tenant_info`, `${GATEWAY_API}/search/approximate-count`]);

  const withId = testClient(fetch, { route: "gateway", cloudId: ` ${CLOUD_ID} ` });
  await withId.myself();
  assert.equal(calls.at(-1)!.url, `${GATEWAY_API}/myself`);
  assert.equal(calls.length, 4);
});

test("a Jira error: status, errorMessages and errors, message `Jira <status>: …`; a 4xx thrown once", async () => {
  const { fetch, calls } = fakeFetch([failure(400, ["Error in the JQL Query: Expecting ')' before the end of the query."], { jql: "bad" })]);
  const err = await testClient(fetch).count("project = (HUB").catch((e: unknown) => e);
  assert.ok(err instanceof JiraError && !(err instanceof JiraAuthError));
  assert.equal(err.name, "JiraError");
  assert.equal(err.status, 400);
  assert.deepEqual(err.errorMessages, ["Error in the JQL Query: Expecting ')' before the end of the query."]);
  assert.deepEqual(err.errors, { jql: "bad" });
  assert.equal(err.message, "Jira 400: Error in the JQL Query: Expecting ')' before the end of the query.; jql: bad");
  assert.equal(err.url, `${SITE_API}/search/approximate-count`);
  assert.ok(isJiraError(err));
  assert.ok(isJiraError(err, 400));
  assert.ok(!isJiraError(err, 404));
  assert.ok(!isJiraError(new Error("x")));
  assert.equal(calls.length, 1);
});

test("401 and 403: JiraAuthError, never retried; an empty body still says something", async () => {
  for (const [status, words] of [[401, "the email and API token weren't accepted"], [403, "the account isn't allowed to do that"]] as const) {
    const { fetch, calls } = fakeFetch([{ status }]);
    const err = await testClient(fetch).myself().catch((e: unknown) => e);
    assert.ok(err instanceof JiraAuthError);
    assert.equal(err.name, "JiraAuthError");
    assert.equal(err.status, status);
    assert.equal(err.message, `Jira ${status}: ${words}`);
    assert.deepEqual(err.errorMessages, []);
    assert.equal(calls.length, 1);
  }
});

test("an error body that isn't JSON: its first 200 characters", async () => {
  const { fetch } = fakeFetch([{ status: 502, body: `<html>${"x".repeat(300)}</html>` }]);
  const err = await testClient(fetch, { attempts: 1 }).myself().catch((e: unknown) => e);
  assert.ok(err instanceof JiraError);
  assert.equal(err.status, 502);
  assert.equal(err.message, `Jira 502: <html>${"x".repeat(194)}`);
});

test("a 5xx and a 429 (waiting out Retry-After) are retried, up to `attempts`", async () => {
  const { fetch, calls } = fakeFetch([failure(503, ["Unavailable"]), failure(429, [], {}, { "Retry-After": "0" }), ok({ count: 2 })]);
  assert.equal(await testClient(fetch).count("assignee = currentUser()"), 2);
  assert.equal(calls.length, 3);

  const { fetch: f2, calls: c2 } = fakeFetch([failure(500, ["Internal"])]);
  const err = await testClient(f2, { attempts: 2 }).myself().catch((e: unknown) => e);
  assert.ok(err instanceof JiraError);
  assert.equal(err.status, 500);
  assert.equal(c2.length, 2);
});

test("no answer: a JiraError of kind network or timeout, status 0", async () => {
  const { fetch, calls } = fakeFetch([new TypeError("fetch failed")]);
  const err = await testClient(fetch, { attempts: 2 }).myself().catch((e: unknown) => e);
  assert.ok(err instanceof JiraError);
  assert.equal(err.kind, "network");
  assert.equal(err.status, 0);
  assert.match(err.message, /^Jira GET \/myself to acme\.atlassian\.net failed: fetch failed/);
  assert.equal(calls.length, 2);

  const hang = (_url: string, init?: { signal?: AbortSignal }) =>
    new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  const t = await testClient(hang, { timeoutMs: 20, attempts: 1 }).myself().catch((e: unknown) => e);
  assert.ok(t instanceof JiraError);
  assert.equal(t.kind, "timeout");
  assert.match(t.message, /timed out after 20ms/);
});

test("the caller's AbortSignal stops a call before any request, on any route, and it isn't retried", async () => {
  const ac = new AbortController();
  ac.abort();
  const { fetch, calls } = fakeFetch([ok(ME)]);
  for (const route of ["site", "auto", "gateway"] as const) {
    for (const run of [(j: ReturnType<typeof testClient>) => j.count("a = 1", { signal: ac.signal }), (j: ReturnType<typeof testClient>) => j.myself({ signal: ac.signal })]) {
      const err = await run(testClient(fetch, { route })).catch((e: unknown) => e);
      assert.ok(err instanceof JiraError);
      assert.equal(err.kind, "aborted");
    }
  }
  assert.equal(calls.length, 0);
});

test("aborting while auto's check is out rejects that call at once; the check still settles the route for the rest", async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const { fetch, calls } = fakeFetch(async (c) => {
    if (c.pathname.endsWith("/myself")) await gate;
    return c.pathname.endsWith("/myself") ? ok(ME) : ok({ count: 4 });
  });
  const jira = testClient(fetch, { route: "auto" });
  const ac = new AbortController();
  const aborted = jira.count("a = 1", { signal: ac.signal }).catch((e: unknown) => e);
  const patient = jira.count("b = 2");
  ac.abort();
  const err = await aborted;
  assert.ok(err instanceof JiraError);
  assert.equal(err.kind, "aborted");
  release();
  assert.equal(await patient, 4);
  assert.equal(jira.route, "site");
  assert.equal(calls.filter((c) => c.pathname.endsWith("/myself")).length, 1);
});
