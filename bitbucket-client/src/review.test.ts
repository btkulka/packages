import assert from "node:assert/strict";
import { test } from "node:test";
import { ME, ME_UUID, pr } from "./fake-fetch.test.js";
import { sameUser, waitingOn, type BitbucketPullRequest } from "./index.js";

const asPr = (p: ReturnType<typeof pr>) => p as unknown as BitbucketPullRequest;

test("sameUser: the uuid with or without braces, in any case, or the account id; nothing matches nothing", () => {
  assert.ok(sameUser({ uuid: ME_UUID }, { uuid: ME_UUID.slice(1, -1).toUpperCase() }));
  assert.ok(sameUser({ account_id: "557058:ben" }, { uuid: "{other}", account_id: "557058:ben" }));
  assert.ok(!sameUser({ uuid: "{a}" }, { uuid: "{b}" }));
  assert.ok(!sameUser({}, {}));
  assert.ok(!sameUser(undefined, ME));
  assert.ok(!sameUser({ uuid: "" }, { uuid: "" }));
});

test("waitingOn: a reviewer who hasn't voted, on an open pull request someone else opened", () => {
  assert.ok(waitingOn(asPr(pr("acme/hub", 1)), ME));
  // No participants entry yet for me, but I'm in reviewers: still waiting.
  assert.ok(waitingOn(asPr(pr("acme/hub", 1, { participants: [] })), ME));
  // Lists without reviewers or participants: taken as a reviewer (reviewQueue asked for exactly those).
  assert.ok(waitingOn(asPr(pr("acme/hub", 1, { participants: undefined, reviewers: undefined })), ME));
  // My account id is enough.
  assert.ok(waitingOn(asPr(pr("acme/hub", 1, { reviewers: [{ account_id: "557058:ben" }], participants: [] })), ME));
});

test("waitingOn: not when I approved, requested changes, opened it, it's a draft or closed, or I'm not a reviewer", () => {
  const voted = (v: Record<string, unknown>) => asPr(pr("acme/hub", 1, { participants: [{ user: { uuid: ME_UUID }, role: "REVIEWER", ...v }] }));
  assert.ok(!waitingOn(voted({ approved: true, state: "approved" }), ME));
  assert.ok(!waitingOn(voted({ approved: true }), ME));
  assert.ok(!waitingOn(voted({ approved: false, state: "changes_requested" }), ME));
  assert.ok(waitingOn(voted({ approved: false, state: null }), ME));
  assert.ok(!waitingOn(asPr(pr("acme/hub", 1, { author: { uuid: ME_UUID } })), ME));
  assert.ok(!waitingOn(asPr(pr("acme/hub", 1, { draft: true })), ME));
  assert.ok(!waitingOn(asPr(pr("acme/hub", 1, { state: "MERGED" })), ME));
  assert.ok(!waitingOn(asPr(pr("acme/hub", 1, { reviewers: [{ uuid: "{someone}" }], participants: [{ user: { uuid: ME_UUID }, role: "PARTICIPANT", approved: false, state: null }] })), ME));
  // Someone else's approval doesn't count for me.
  assert.ok(waitingOn(asPr(pr("acme/hub", 1, { participants: [{ user: { uuid: "{x}" }, role: "REVIEWER", approved: true, state: "approved" }] })), ME));
});
