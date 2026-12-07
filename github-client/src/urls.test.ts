import assert from "node:assert/strict";
import { test } from "node:test";
import { githubNotificationsUrl, githubSearchUrl, githubWebUrl } from "./index.js";

const q = (url: string) => new URL(url).searchParams;

test("githubSearchUrl: a pull request search opens github.com/pulls, anything else the issue search", () => {
  const pr = githubSearchUrl("is:pr is:open review-requested:@me");
  assert.ok(pr.startsWith("https://github.com/pulls?"));
  assert.equal(q(pr).get("q"), "is:pr is:open review-requested:@me");
  assert.equal(q(pr).get("type"), null);

  for (const s of ["type:pr author:ben", "is:open is:pull-request"]) assert.ok(githubSearchUrl(s).startsWith("https://github.com/pulls?"), s);

  const iss = githubSearchUrl("is:issue is:open assignee:@me");
  assert.ok(iss.startsWith("https://github.com/search?"));
  assert.equal(q(iss).get("q"), "is:issue is:open assignee:@me");
  assert.equal(q(iss).get("type"), "issues");

  assert.ok(githubSearchUrl("is:private").startsWith("https://github.com/search?"));
});

test("githubSearchUrl: login replaces every @me (and nothing that merely starts with it); web for GitHub Enterprise", () => {
  const url = githubSearchUrl("is:pr review-requested:@me author:@meow involves:@me", { login: " ben ", web: "https://ghe.acme.test/" });
  assert.ok(url.startsWith("https://ghe.acme.test/pulls?"));
  assert.equal(q(url).get("q"), "is:pr review-requested:ben author:@meow involves:ben");
  assert.equal(q(githubSearchUrl("is:pr author:@me", { login: "" })).get("q"), "is:pr author:@me");
});

test("githubNotificationsUrl and githubWebUrl", () => {
  assert.equal(githubNotificationsUrl(), "https://github.com/notifications");
  assert.equal(githubNotificationsUrl("https://ghe.acme.test/"), "https://ghe.acme.test/notifications");
  assert.equal(githubWebUrl(), "https://github.com");
  assert.equal(githubWebUrl("https://api.github.com/"), "https://github.com");
  assert.equal(githubWebUrl("https://ghe.acme.test/api/v3"), "https://ghe.acme.test");
});
