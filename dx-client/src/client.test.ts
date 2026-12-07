import assert from "node:assert/strict";
import { test } from "node:test";
import { dxiAnswer, failure, fakeFetch, ok, snapshot, testClient } from "./fake-fetch.test.js";
import { createDxClient, DxAuthError, dxAppUrl, DxError, isDxError } from "./index.js";

const whoami = {
  auth_token_type: "personal_access_token",
  account: { name: "Atlassian" },
  user: { id: "MTJ2", name: "Ben", email: "ben@example.com" },
  team: {
    id: "NTk3",
    name: "DX Platform",
    lead: { id: "MTJ3", name: "Lead", email: "lead@example.com" },
    contributors: [{ id: "MTJ2", name: "Ben", email: "ben@example.com" }],
  },
};

test("every request: a GET to <family>.<method> with the Bearer token, asking for JSON", async () => {
  const { fetch, calls } = fakeFetch([ok(whoami)]);
  const me = await testClient(fetch).whoami();
  assert.equal(me.user?.name, "Ben");
  assert.equal(me.team?.contributors?.length, 1);
  assert.equal(calls[0]!.url, "https://api.getdx.com/auth.whoami");
  assert.equal(calls[0]!.method, "GET");
  assert.equal(calls[0]!.headers.Authorization, "Bearer dx_test");
  assert.equal(calls[0]!.headers.Accept, "application/json");
  assert.equal(calls[0]!.headers["Content-Type"], undefined);
  assert.equal(calls[0]!.init.body, undefined);
});

test("call: params as a query string (lists comma-separated, null left out), or POSTed as JSON", async () => {
  const { fetch, calls } = fakeFetch([ok({ results: [] })]);
  const dx = testClient(fetch);
  const r = await dx.call<{ ok: boolean; results: unknown[] }>("snapshots.driverScores", { snapshot_id: "S1", team_ids: ["a", "", "b"], skip: null, gone: undefined, n: 3, yes: true });
  assert.deepEqual(r, { ok: true, results: [] });
  assert.equal(calls[0]!.pathname, "/snapshots.driverScores");
  assert.deepEqual(calls[0]!.query, { snapshot_id: "S1", team_ids: "a,b", n: "3", yes: "true" });

  await dx.call("teams.info", { team_id: "T1", tags: ["x"] }, { post: true });
  assert.equal(calls[1]!.url, "https://api.getdx.com/teams.info");
  assert.equal(calls[1]!.method, "POST");
  assert.equal(calls[1]!.headers["Content-Type"], "application/json");
  assert.deepEqual(calls[1]!.json, { team_id: "T1", tags: ["x"] });

  await dx.call("/teams.list");
  assert.equal(calls[2]!.url, "https://api.getdx.com/teams.list");

  const err = await dx.call("../admin").catch((e: unknown) => e);
  assert.ok(isDxError(err, "invalid_arguments"));
  assert.equal(calls.length, 3);
});

test("no token: DxAuthError (status 0, missing_token) before any request", async () => {
  const { fetch, calls } = fakeFetch([ok()]);
  for (const token of ["", "  ", null, undefined]) {
    const err = await createDxClient({ token, fetch }).snapshots.list().catch((e: unknown) => e);
    assert.ok(err instanceof DxAuthError && err instanceof DxError);
    assert.equal(err.status, 0);
    assert.equal(err.code, "missing_token");
    assert.match(err.message, /No DX token/);
  }
  assert.equal(calls.length, 0);
});

test("ok: false with a 200 is a failure, never retried; invalid_auth and not_authed are DxAuthErrors", async () => {
  const { fetch, calls } = fakeFetch([failure(200, "invalid_auth"), failure(200, "not_authed"), failure(200, "something_new")]);
  const dx = testClient(fetch);
  const a = await dx.whoami().catch((e: unknown) => e);
  assert.ok(a instanceof DxAuthError);
  assert.equal(a.name, "DxAuthError");
  assert.equal(a.status, 200);
  assert.equal(a.code, "invalid_auth");
  assert.match(a.message, /^DX auth\.whoami failed \(200 invalid_auth\): DX didn't accept the token/);
  assert.ok(isDxError(a, "invalid_auth"));
  assert.ok(!isDxError(a, "not_found"));
  assert.ok(!isDxError(new Error("x")));

  const b = await dx.teams.list().catch((e: unknown) => e);
  assert.ok(b instanceof DxAuthError);
  assert.equal(b.code, "not_authed");

  const c = await dx.teams.list().catch((e: unknown) => e);
  assert.ok(c instanceof DxError && !(c instanceof DxAuthError));
  assert.equal(c.code, "something_new");
  assert.equal(c.message, "DX teams.list failed (200 something_new)");
  assert.equal(calls.length, 3);
});

test("401 is a DxAuthError; 403 not_authorized names the scope; 400 invalid_arguments carries error_details", async () => {
  const { fetch, calls } = fakeFetch([
    failure(401, "not_authed"),
    failure(403, "not_authorized"),
    failure(400, "invalid_arguments", { error_details: { team_ids: ["is not in the snapshot"] } }),
    { status: 401, body: "" },
  ]);
  const dx = testClient(fetch);
  const a = await dx.snapshots.dxiScores({ snapshotId: "S1" }).catch((e: unknown) => e);
  assert.ok(a instanceof DxAuthError);
  assert.equal(a.status, 401);

  const b = await dx.snapshots.dxiScores({ snapshotId: "S1" }).catch((e: unknown) => e);
  assert.ok(b instanceof DxError && !(b instanceof DxAuthError));
  assert.equal(b.code, "not_authorized");
  assert.match(b.message, /snapshots:read/);

  const c = await dx.snapshots.dxiScores({ snapshotId: "S1", teamIds: ["T9"] }).catch((e: unknown) => e);
  assert.ok(isDxError(c, "invalid_arguments"));
  assert.deepEqual(c.details, { team_ids: ["is not in the snapshot"] });
  assert.match(c.message, /^DX snapshots\.dxiScores failed \(400 invalid_arguments\): an argument is missing or wrong: \{"team_ids"/);

  const d = await dx.whoami().catch((e: unknown) => e);
  assert.ok(d instanceof DxAuthError);
  assert.equal(d.code, "not_authed");
  assert.equal(calls.length, 4);
});

test("a 429 waits out Retry-After and a 5xx backs off, up to `attempts`; a body that isn't JSON gives its first 200 characters", async () => {
  const { fetch, calls } = fakeFetch([failure(429, "rate_limited", {}, { "Retry-After": "0" }), { status: 502, body: "Bad gateway" }, ok({ teams: [] })]);
  assert.deepEqual(await testClient(fetch).teams.list(), []);
  assert.equal(calls.length, 3);

  const { fetch: f2, calls: c2 } = fakeFetch([{ status: 503, body: `<html>${"x".repeat(300)}</html>` }]);
  const err = await testClient(f2, { attempts: 2 }).teams.list().catch((e: unknown) => e);
  assert.ok(err instanceof DxError);
  assert.equal(err.status, 503);
  assert.equal(err.code, null);
  assert.equal(err.message, `DX teams.list failed (503): <html>${"x".repeat(194)}`);
  assert.equal(c2.length, 2);
});

test("no answer: a DxError of kind (and code) network or timeout, status 0; an abort isn't retried", async () => {
  const { fetch, calls } = fakeFetch([new TypeError("fetch failed")]);
  const err = await testClient(fetch, { attempts: 2 }).whoami().catch((e: unknown) => e);
  assert.ok(err instanceof DxError);
  assert.equal(err.kind, "network");
  assert.equal(err.code, "network");
  assert.equal(err.status, 0);
  assert.match(err.message, /^DX auth\.whoami to api\.getdx\.com failed: fetch failed/);
  assert.equal(calls.length, 2);

  const hang = (_url: string, init?: { signal?: AbortSignal }) =>
    new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  const t = await testClient(hang, { timeoutMs: 20, attempts: 1 }).whoami().catch((e: unknown) => e);
  assert.ok(isDxError(t, "timeout"));
  assert.match(t.message, /timed out after 20ms/);

  const ac = new AbortController();
  ac.abort();
  const { fetch: f3, calls: c3 } = fakeFetch([ok()]);
  const a = await testClient(f3).whoami({ signal: ac.signal }).catch((e: unknown) => e);
  assert.ok(isDxError(a, "aborted"));
  assert.equal(c3.length, 0);
});

test("whoami with an organization token: no user, no team", async () => {
  const { fetch } = fakeFetch([ok({ auth_token_type: "account_web_api_token", account: { name: "Atlassian" }, user: null, team: null })]);
  const me = await testClient(fetch).whoami();
  assert.equal(me.auth_token_type, "account_web_api_token");
  assert.equal(me.user, null);
  assert.equal(me.team, null);
});

test("teams.list: the teams, or [] when DX leaves them out", async () => {
  const team = { id: "NTA4Nzc", name: "Core Data", parent_id: "NTA2MTk", manager_id: "NTEyMDUw", ancestors: ["LTE", "NTA2MTk"], parent: true, last_changed_at: "2024-03-19T22:36:47.448Z", contributors: 0, reference_id: null };
  const { fetch, calls } = fakeFetch([ok({ teams: [team] }), ok({})]);
  const dx = testClient(fetch);
  assert.deepEqual(await dx.teams.list(), [team]);
  assert.equal(calls[0]!.pathname, "/teams.list");
  assert.deepEqual(await dx.teams.list(), []);
});

test("teams.info by team_id or reference_id; neither is refused before a request", async () => {
  const team = { lead: { id: "1234", name: "Jane Doe", email: "jane@example.com", developer: true }, contributors: [{ id: "5678", name: "John Smith", email: "john@example.com" }] };
  const { fetch, calls } = fakeFetch([ok({ team }), ok({ team })]);
  const dx = testClient(fetch);
  assert.deepEqual(await dx.teams.info({ teamId: " NTk3 " }), team);
  assert.deepEqual(calls[0]!.query, { team_id: "NTk3" });
  await dx.teams.info({ referenceId: "06BEC4E0" });
  assert.deepEqual(calls[1]!.query, { reference_id: "06BEC4E0" });
  const err = await dx.teams.info({ teamId: " " }).catch((e: unknown) => e);
  assert.ok(isDxError(err, "invalid_arguments"));
  assert.equal(err.status, 0);
  assert.equal(calls.length, 2);
});

test("teams.findByMembers: team_emails comma-separated (the docs' answer has no ok, which is fine); none is refused; team_not_found is a DxError", async () => {
  const team = { id: "NTk3", name: "DX Platform", members: [{ id: "1", name: "A", email: "a@example.com" }], manager: { id: "2", name: "M", email: "m@example.com" } };
  const { fetch, calls } = fakeFetch([{ status: 200, body: { team } }, failure(200, "team_not_found")]);
  const dx = testClient(fetch);
  const t = await dx.teams.findByMembers([" a@example.com", "", "b@example.com "]);
  assert.equal(t.name, "DX Platform");
  assert.equal(t.members?.[0]!.email, "a@example.com");
  assert.deepEqual(calls[0]!.query, { team_emails: "a@example.com,b@example.com" });
  const err = await dx.teams.findByMembers(["c@example.com"]).catch((e: unknown) => e);
  assert.ok(isDxError(err, "team_not_found"));
  const none = await dx.teams.findByMembers([" "]).catch((e: unknown) => e);
  assert.ok(isDxError(none, "invalid_arguments"));
  assert.equal(calls.length, 2);
});

test("snapshots.list as DX gives it; latest is the newest completed one that wasn't deleted", async () => {
  const list = [
    snapshot("old", "2025-10-01"),
    snapshot("deleted", "2026-11-01", { deleted_at: "2026-11-10T00:00:00Z" }),
    snapshot("running", "2026-11-15", { completed_at: null }),
    snapshot("newest", "2026-08-02"),
    snapshot("mid", "2026-02-01"),
  ];
  const { fetch, calls } = fakeFetch([ok({ snapshots: list }), ok({ snapshots: list }), ok({ snapshots: [snapshot("r", "2026-01-01", { completed_at: null })] }), ok({})]);
  const dx = testClient(fetch);
  assert.deepEqual((await dx.snapshots.list()).map((s) => s.id), ["old", "deleted", "running", "newest", "mid"]);
  assert.equal(calls[0]!.pathname, "/snapshots.list");
  assert.equal((await dx.snapshots.latest())?.id, "newest");
  assert.equal(await dx.snapshots.latest(), undefined);
  assert.deepEqual(await dx.snapshots.list(), []);
});

test("snapshots.dxiScores: snapshot_id and the filters comma-separated; the score is results[0].score", async () => {
  const { fetch, calls } = fakeFetch([ok(dxiAnswer())]);
  const dx = testClient(fetch);
  const r = await dx.snapshots.dxiScores({ snapshotId: " MjUyNbaY ", teamIds: ["NTk3", "NTk4"], groupIds: [], branchIds: [" "] });
  assert.equal(calls[0]!.pathname, "/snapshots.dxiScores");
  assert.deepEqual(calls[0]!.query, { snapshot_id: "MjUyNbaY", team_ids: "NTk3,NTk4" });
  assert.equal(r.results[0]!.score, 75);
  assert.equal(r.results[0]!.hidden, false);
  assert.equal(r.results[0]!.drivers[0]!.benchmark?.p_75, 71);
  assert.equal(r.filters.snapshot.scheduled_for, "2026-08-02");

  const err = await dx.snapshots.dxiScores({ snapshotId: "" }).catch((e: unknown) => e);
  assert.ok(isDxError(err, "invalid_arguments"));
  assert.equal(calls.length, 1);
});

test("baseUrl, and dxAppUrl for DX's web app", async () => {
  const { fetch, calls } = fakeFetch([ok(whoami)]);
  await createDxClient({ token: "t", fetch, baseUrl: "https://dx.example.test/" }).whoami();
  assert.equal(calls[0]!.url, "https://dx.example.test/auth.whoami");
  assert.equal(dxAppUrl(), "https://app.getdx.com");
  assert.equal(dxAppUrl("/teams"), "https://app.getdx.com/teams");
  assert.equal(dxAppUrl("snapshot_status"), "https://app.getdx.com/snapshot_status");
});
