import assert from "node:assert/strict";
import { test } from "node:test";
import { API, ME, ME_UUID, failure, fakeFetch, ok, page, pr, repo, testClient } from "./fake-fetch.test.js";
import { BitbucketAuthError, BitbucketError, bitbucketPullRequestsUrl, createBitbucketClient, isBitbucketError } from "./index.js";

const basic = (user: string, pass: string) => `Basic ${btoa(`${user}:${pass}`)}`;

test("every call signs in with Basic auth (the account email and the token) and asks for JSON; JSON only with a body", async () => {
  const { fetch, calls } = fakeFetch([ok(ME), ok({ id: 1 }, 201)]);
  const bb = testClient(fetch, { email: " ben@example.com ", token: " tok\n" });
  const me = await bb.user();
  assert.equal(me.display_name, "Ben Kulka");
  assert.equal(calls[0]!.url, `${API}/user`);
  assert.equal(calls[0]!.method, "GET");
  assert.equal(calls[0]!.headers.Authorization, basic("ben@example.com", "tok"));
  assert.equal(calls[0]!.headers.Accept, "application/json");
  assert.equal(calls[0]!.headers["Content-Type"], undefined);
  assert.equal(calls[0]!.init.body, undefined);

  await bb.request("post", "repositories/acme/hub/pullrequests/1/approve", {});
  assert.equal(calls[1]!.method, "POST");
  assert.equal(calls[1]!.url, `${API}/repositories/acme/hub/pullrequests/1/approve`);
  assert.equal(calls[1]!.headers["Content-Type"], "application/json");
});

test("no credentials: BitbucketAuthError naming what's missing, status 0, before any request", async () => {
  const { fetch, calls } = fakeFetch([ok(ME)]);
  for (const [opts, words] of [
    [{ email: "" }, /email is missing/],
    [{ token: "  " }, /token is missing/],
    [{ email: null, token: undefined }, /email and token are missing/],
  ] as const) {
    const signedIn = { email: "ben@example.com", token: "tok" };
    const bb = createBitbucketClient({ ...signedIn, fetch, ...opts });
    for (const run of [() => bb.user(), () => bb.repositories("acme"), () => bb.reviewQueue({ workspaces: ["acme"] }), () => bb.request("GET", "/user")]) {
      const err = await run().catch((e: unknown) => e);
      assert.ok(err instanceof BitbucketAuthError && err instanceof BitbucketError);
      assert.equal(err.status, 0);
      assert.match(err.message, /^No Bitbucket credentials/);
      assert.match(err.message, words);
    }
  }
  assert.equal(calls.length, 0);
});

test("user: kept after the first success, asked again after a failure", async () => {
  const { fetch, calls } = fakeFetch([failure(500, "Something broke"), ok(ME), ok({ other: true })]);
  const bb = testClient(fetch, { attempts: 1 });
  await assert.rejects(bb.user(), BitbucketError);
  assert.equal((await bb.user()).uuid, ME_UUID);
  assert.equal((await bb.user()).uuid, ME_UUID);
  assert.equal(calls.length, 2);
});

test("repositories: role, q, sort and pagelen as Bitbucket's parameters (spaces as %20), following next up to max", async () => {
  const next = `${API}/repositories/acme?role=contributor&page=2`;
  const { fetch, calls } = fakeFetch([page([repo("acme/a"), repo("acme/b")], next), page([repo("acme/c")])]);
  const repos = await testClient(fetch).repositories("acme", { role: "contributor", q: 'project.key = "WEB"', sort: "-updated_on" });
  assert.deepEqual(repos.map((r) => r.full_name), ["acme/a", "acme/b", "acme/c"]);
  assert.equal(calls[0]!.path, "/repositories/acme");
  assert.deepEqual(calls[0]!.query, { role: "contributor", q: 'project.key = "WEB"', sort: "-updated_on", pagelen: "100" });
  assert.match(calls[0]!.rawQuery, /q=project\.key%20%3D%20%22WEB%22/);
  assert.equal(calls[1]!.url, next);
});

test("repositories: max stops paging and trims; pagelen stays within 10 to 100", async () => {
  const { fetch, calls } = fakeFetch([page([repo("acme/a"), repo("acme/b"), repo("acme/c")], `${API}/repositories/acme?page=2`)]);
  const bb = testClient(fetch);
  assert.deepEqual((await bb.repositories("acme", { max: 2 })).map((r) => r.full_name), ["acme/a", "acme/b"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.query.pagelen, "10");
  await bb.repositories("acme", { max: 3 });
  assert.equal(calls.length, 2);
  await bb.repositories("acme", { max: 500 }).catch(() => undefined);
  assert.equal(calls[2]!.query.pagelen, "100");
});

test("paging: a next address on another host isn't followed; a next that repeats ends the list", async () => {
  const { fetch, calls } = fakeFetch([page([repo("acme/a")], "https://evil.test/2.0/repositories/acme?page=2")]);
  const err = await testClient(fetch).repositories("acme").catch((e: unknown) => e);
  assert.ok(err instanceof BitbucketError);
  assert.match(err.message, /another host/);
  assert.equal(calls.length, 1);

  const loop = `${API}/repositories/acme?page=2`;
  const { fetch: f2, calls: c2 } = fakeFetch([page([repo("acme/a")], loop), page([repo("acme/b")], loop)]);
  assert.equal((await testClient(f2).repositories("acme")).length, 2);
  assert.equal(c2.length, 2);
});

test("a custom baseUrl: paths go under it, and its own next links are followed", async () => {
  const base = "https://proxy.test/bb/2.0";
  const { fetch, calls } = fakeFetch([page([repo("acme/a")], `${base}/repositories/acme?page=2`), page([repo("acme/b")])]);
  const repos = await testClient(fetch, { baseUrl: `${base}/` }).repositories("acme");
  assert.equal(repos.length, 2);
  assert.equal(calls[0]!.url.split("?")[0], `${base}/repositories/acme`);
  assert.equal(calls[1]!.url, `${base}/repositories/acme?page=2`);
});

test("pullRequests: the repository's path, state, q and fields encoded, pagelen up to 50", async () => {
  const { fetch, calls } = fakeFetch([page([pr("acme/hub", 1)])]);
  const prs = await testClient(fetch).pullRequests(" acme/hub ", { state: "OPEN", q: `reviewers.uuid="${ME_UUID}"`, fields: "+values.participants", max: 200 });
  assert.equal(prs.length, 1);
  assert.equal(prs[0]!.links?.html?.href, "https://bitbucket.org/acme/hub/pull-requests/1");
  const c = calls[0]!;
  assert.equal(c.path, "/repositories/acme/hub/pullrequests");
  assert.deepEqual(c.query, { state: "OPEN", q: `reviewers.uuid="${ME_UUID}"`, fields: "+values.participants", pagelen: "50" });
  assert.match(c.rawQuery, /q=reviewers\.uuid%3D%22%7B0f0e0d0c-aaaa-bbbb-cccc-111122223333%7D%22/);
  assert.match(c.rawQuery, /fields=%2Bvalues\.participants/);
});

test("pullRequests: anything but workspace/repo is refused without a request", async () => {
  const { fetch, calls } = fakeFetch([page([])]);
  const bb = testClient(fetch);
  for (const name of ["", "hub", "acme/hub/extra", "/"]) {
    const err = await bb.pullRequests(name).catch((e: unknown) => e);
    assert.ok(err instanceof BitbucketError);
    assert.match(err.message, /workspace\/repo/);
  }
  assert.equal(calls.length, 0);
});

test("authoredPullRequests: /workspaces/{ws}/pullrequests/{my uuid}, OPEN by default; or someone else's", async () => {
  const { fetch, calls } = fakeFetch((c) => (c.path === "/user" ? ok(ME) : page([pr("acme/hub", 3, { author: { uuid: ME_UUID } })])));
  const bb = testClient(fetch);
  const mine = await bb.authoredPullRequests("acme");
  assert.equal(mine.length, 1);
  assert.equal(calls[0]!.path, "/user");
  assert.equal(calls[1]!.url.split("?")[0], `${API}/workspaces/acme/pullrequests/%7B0f0e0d0c-aaaa-bbbb-cccc-111122223333%7D`);
  assert.deepEqual(calls[1]!.query, { state: "OPEN", pagelen: "50" });

  await bb.authoredPullRequests("acme", { user: "557058:other", state: "MERGED", max: 5 });
  assert.equal(calls.length, 3, "no second /user: it was kept, and an explicit user needs none");
  assert.equal(calls[2]!.path, "/workspaces/acme/pullrequests/557058%3Aother");
  assert.deepEqual(calls[2]!.query, { state: "MERGED", pagelen: "10" });

  const err = await bb.authoredPullRequests(" ").catch((e: unknown) => e);
  assert.ok(err instanceof BitbucketError);
  assert.match(err.message, /needs a workspace/);
});

/** A Bitbucket for the review queue: me, a workspace's repos, and pull requests per repo. */
function bitbucket(prsByRepo: Record<string, unknown[] | number>, repos: string[] = Object.keys(prsByRepo)) {
  return fakeFetch((c) => {
    if (c.path === "/user") return ok(ME);
    const ws = c.path.match(/^\/repositories\/([^/]+)$/);
    if (ws) return page(repos.filter((r) => r.startsWith(`${decodeURIComponent(ws[1]!)}/`)).map((r) => repo(r)));
    const m = c.path.match(/^\/repositories\/([^/]+\/[^/]+)\/pullrequests$/);
    const got = m ? prsByRepo[decodeURIComponent(m[1]!)] : undefined;
    if (typeof got === "number") return failure(got, got === 404 ? "Repository not found" : "Nope");
    return got ? page(got) : failure(404, "Repository not found");
  });
}

test("reviewQueue: my contributor repos, most recently updated first; one ask per repo for PRs I review; waiting = not voted, not mine", async () => {
  const { fetch, calls } = bitbucket({
    "acme/hub": [
      pr("acme/hub", 1, { updated_on: "2026-11-21T09:00:00.000000+00:00" }),
      pr("acme/hub", 2, { participants: [{ user: { uuid: ME_UUID }, role: "REVIEWER", approved: true, state: "approved" }] }),
    ],
    "acme/api": [
      pr("acme/api", 7, { participants: [{ user: { uuid: ME_UUID.toUpperCase() }, role: "REVIEWER", approved: false, state: "changes_requested" }] }),
      pr("acme/api", 8, { updated_on: "2026-11-22T09:00:00.000000+00:00" }),
    ],
    "acme/old": [],
  });
  const q = await testClient(fetch).reviewQueue({ workspaces: ["acme"] });
  assert.deepEqual(q.repos, ["acme/hub", "acme/api", "acme/old"]);
  assert.deepEqual(q.errors, []);
  assert.deepEqual(q.pullRequests.map((p) => `${p.destination?.repository?.full_name}#${p.id}`), ["acme/api#8", "acme/hub#1", "acme/hub#2", "acme/api#7"]);
  assert.deepEqual(q.waiting.map((p) => p.id), [8, 1]);

  const list = calls.find((c) => c.path === "/repositories/acme")!;
  assert.deepEqual(list.query, { role: "contributor", sort: "-updated_on", pagelen: "30" });
  const asks = calls.filter((c) => c.path.endsWith("/pullrequests"));
  assert.equal(asks.length, 3);
  for (const a of asks) assert.deepEqual(a.query, { state: "OPEN", q: `reviewers.uuid="${ME_UUID}"`, fields: "+values.participants,+values.reviewers", pagelen: "50" });
});

test("reviewQueue: a repo that fails goes in errors and the rest still count; a workspace that can't be listed too", async () => {
  const { fetch } = bitbucket({ "acme/hub": [pr("acme/hub", 1)], "acme/secret": 403, "acme/gone": 404 });
  const q = await testClient(fetch, { attempts: 1 }).reviewQueue({ repos: ["acme/hub", "acme/secret", "ACME/HUB", " acme/gone "] });
  assert.deepEqual(q.repos, ["acme/hub", "acme/secret", "acme/gone"]);
  assert.equal(q.pullRequests.length, 1);
  assert.equal(q.waiting.length, 1);
  assert.deepEqual(q.errors, [
    { repo: "acme/secret", message: "Bitbucket 403: Nope" },
    { repo: "acme/gone", message: "Bitbucket 404: Repository not found" },
  ]);

  const { fetch: f2 } = fakeFetch((c) => (c.path === "/user" ? ok(ME) : c.path === "/repositories/nope" ? failure(404, "No workspace with identifier 'nope'.") : c.path === "/repositories/acme" ? page([repo("acme/hub")]) : page([pr("acme/hub", 1)])));
  const q2 = await testClient(f2, { attempts: 1 }).reviewQueue({ workspaces: ["nope", "acme"] });
  assert.deepEqual(q2.repos, ["acme/hub"]);
  assert.equal(q2.pullRequests.length, 1);
  assert.deepEqual(q2.errors, [{ repo: "nope", message: "Bitbucket 404: No workspace with identifier 'nope'." }]);
});

test("reviewQueue: given repos skip the workspace list; a bad sign-in throws instead of counting zero", async () => {
  const { fetch, calls } = bitbucket({ "acme/hub": [] });
  await testClient(fetch).reviewQueue({ repos: ["acme/hub"], workspaces: ["acme"] });
  assert.equal(calls.filter((c) => c.path === "/repositories/acme").length, 0);

  const { fetch: f2 } = fakeFetch([failure(401, "Unauthorized")]);
  const err = await testClient(f2).reviewQueue({ workspaces: ["acme"] }).catch((e: unknown) => e);
  assert.ok(err instanceof BitbucketAuthError);
  assert.equal(err.status, 401);

  const none = await testClient(f2).reviewQueue({ repos: [" "], workspaces: [] }).catch((e: unknown) => e);
  assert.ok(none instanceof BitbucketError);
  assert.match(none.message, /needs repos/);
});

test("reviewQueue: the workspace's repo list is kept 30 minutes (repoCacheMs), per workspace and limit", async () => {
  const { fetch, calls } = bitbucket({ "acme/hub": [], "acme/api": [] });
  const bb = testClient(fetch);
  await bb.reviewQueue({ workspaces: ["acme"] });
  await bb.reviewQueue({ workspaces: ["ACME"] });
  await bb.reviewQueue({ workspaces: ["acme"], repoLimit: 1 });
  assert.equal(calls.filter((c) => c.path === "/repositories/acme").length, 1);
  const third = await bb.reviewQueue({ workspaces: ["acme"], repoLimit: 1 });
  assert.deepEqual(third.repos, ["acme/hub"]);
  await bb.reviewQueue({ workspaces: ["acme"], repoLimit: 50 });
  assert.equal(calls.filter((c) => c.path === "/repositories/acme").length, 2, "a bigger limit than the kept list asks again");

  const { fetch: f2, calls: c2 } = bitbucket({ "acme/hub": [] });
  const fresh = testClient(f2, { repoCacheMs: 0 });
  await fresh.reviewQueue({ workspaces: ["acme"] });
  await fresh.reviewQueue({ workspaces: ["acme"] });
  assert.equal(c2.filter((c) => c.path === "/repositories/acme").length, 2);
});

test("reviewQueue: at most `concurrency` repos asked at a time", async () => {
  let open = 0;
  let most = 0;
  const repos = Array.from({ length: 9 }, (_, i) => `acme/r${i}`);
  const { fetch } = fakeFetch(async (c) => {
    if (c.path === "/user") return ok(ME);
    open++;
    most = Math.max(most, open);
    await new Promise((r) => setTimeout(r, 5));
    open--;
    return page([]);
  });
  const q = await testClient(fetch).reviewQueue({ repos, concurrency: 3 });
  assert.equal(q.repos.length, 9);
  assert.equal(most, 3);
  most = 0;
  await testClient(fetch).reviewQueue({ repos });
  assert.equal(most, 6, "six by default");
});

test("reviewQueue: an abort is thrown, not filed under errors", async () => {
  const ac = new AbortController();
  const { fetch } = fakeFetch(async (c) => {
    if (c.path === "/user") return ok(ME);
    ac.abort();
    return page([]);
  });
  const err = await testClient(fetch).reviewQueue({ repos: ["acme/a", "acme/b"], signal: ac.signal }).catch((e: unknown) => e);
  assert.ok(err instanceof BitbucketError);
  assert.equal(err.kind, "aborted");
});

test("a Bitbucket error: status, message and detail; message `Bitbucket <status>: …`; a 4xx thrown once", async () => {
  const { fetch, calls } = fakeFetch([failure(400, "Invalid query", "Invalid field name 'reviewer'")]);
  const err = await testClient(fetch).pullRequests("acme/hub", { q: 'reviewer.uuid="x"' }).catch((e: unknown) => e);
  assert.ok(err instanceof BitbucketError && !(err instanceof BitbucketAuthError));
  assert.equal(err.name, "BitbucketError");
  assert.equal(err.status, 400);
  assert.equal(err.bitbucketMessage, "Invalid query");
  assert.equal(err.detail, "Invalid field name 'reviewer'");
  assert.equal(err.message, "Bitbucket 400: Invalid query (Invalid field name 'reviewer')");
  assert.ok(isBitbucketError(err));
  assert.ok(isBitbucketError(err, 400));
  assert.ok(!isBitbucketError(err, 404));
  assert.ok(!isBitbucketError(new Error("x")));
  assert.equal(calls.length, 1);
});

test("401 and 403: BitbucketAuthError, never retried; an empty body still says something", async () => {
  for (const [status, words] of [[401, "the email and API token weren't accepted"], [403, "the token's scopes don't allow that"]] as const) {
    const { fetch, calls } = fakeFetch([{ status }]);
    const err = await testClient(fetch).user().catch((e: unknown) => e);
    assert.ok(err instanceof BitbucketAuthError);
    assert.equal(err.name, "BitbucketAuthError");
    assert.equal(err.status, status);
    assert.equal(err.message, `Bitbucket ${status}: ${words}`);
    assert.equal(err.detail, undefined);
    assert.equal(calls.length, 1);
  }
});

test("a 5xx and a 429 (waiting out Retry-After) are retried, up to `attempts`; an HTML body is cut to 200 characters", async () => {
  const { fetch, calls } = fakeFetch([failure(503, "Unavailable"), failure(429, "Rate limit for this resource has been exceeded", undefined, { "Retry-After": "0" }), ok(ME)]);
  assert.equal((await testClient(fetch).user()).uuid, ME_UUID);
  assert.equal(calls.length, 3);

  const { fetch: f2, calls: c2 } = fakeFetch([{ status: 502, body: `<html>${"x".repeat(300)}</html>` }]);
  const err = await testClient(f2, { attempts: 2 }).user().catch((e: unknown) => e);
  assert.ok(err instanceof BitbucketError);
  assert.equal(err.status, 502);
  assert.equal(err.message, `Bitbucket 502: <html>${"x".repeat(194)}`);
  assert.equal(c2.length, 2);
});

test("no answer: a BitbucketError of kind network or timeout, status 0; an abort isn't retried", async () => {
  const { fetch, calls } = fakeFetch([new TypeError("fetch failed")]);
  const err = await testClient(fetch, { attempts: 2 }).user().catch((e: unknown) => e);
  assert.ok(err instanceof BitbucketError);
  assert.equal(err.kind, "network");
  assert.equal(err.status, 0);
  assert.match(err.message, /^Bitbucket GET \/2\.0\/user to api\.bitbucket\.org failed: fetch failed/);
  assert.equal(calls.length, 2);

  const hang = (_url: string, init?: { signal?: AbortSignal }) =>
    new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  const t = await testClient(hang, { timeoutMs: 20, attempts: 1 }).user().catch((e: unknown) => e);
  assert.ok(t instanceof BitbucketError);
  assert.equal(t.kind, "timeout");

  const ac = new AbortController();
  ac.abort();
  const { fetch: f3, calls: c3 } = fakeFetch([ok(ME)]);
  const a = await testClient(f3).user({ signal: ac.signal }).catch((e: unknown) => e);
  assert.ok(a instanceof BitbucketError);
  assert.equal(a.kind, "aborted");
  assert.equal(c3.length, 0);
});

test("bitbucketPullRequestsUrl: Bitbucket's own page of your pull requests", () => {
  assert.equal(bitbucketPullRequestsUrl(), "https://bitbucket.org/dashboard/pullrequests");
});
