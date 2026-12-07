import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hasJiraAuth, JIRA_ENV, jiraFromEnv, missingJiraFields } from "./index.js";

test("jiraFromEnv: each field from its variable, trimmed, blanks left out", () => {
  const env = { JIRA_SITE: " acme.atlassian.net ", JIRA_EMAIL: "ben@example.com\n", JIRA_API_TOKEN: "  ", OTHER: "x" };
  assert.deepEqual(jiraFromEnv(env), { site: "acme.atlassian.net", email: "ben@example.com" });
  assert.deepEqual(jiraFromEnv({}), {});
});

test("hasJiraAuth: the site, the email and the token all there; missingJiraFields names the rest", () => {
  assert.equal(hasJiraAuth({ site: "acme.atlassian.net", email: "ben@example.com", token: "tok" }), true);
  assert.equal(hasJiraAuth({ site: "acme.atlassian.net", email: "ben@example.com", token: " " }), false);
  assert.equal(hasJiraAuth({ email: "ben@example.com", token: "tok" }), false);
  assert.equal(hasJiraAuth({}), false);
  assert.deepEqual(missingJiraFields({ email: "ben@example.com", token: null }), ["site", "token"]);
  assert.deepEqual(missingJiraFields({ site: "a", email: "b", token: "c" }), []);
});

test("package.json's Benhäus credential names the same fields and variables, and tests /myself on the site with Basic auth", () => {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
  const cred = pkg.benhaus.credential;
  assert.equal(cred.label, "Jira");
  assert.deepEqual(
    Object.fromEntries(cred.fields.map((f: { name: string; env: string }) => [f.name, f.env])),
    JIRA_ENV,
  );
  const secret = cred.fields.filter((f: { secret: boolean }) => f.secret).map((f: { name: string }) => f.name);
  assert.deepEqual(secret, ["token"]);
  assert.equal(cred.test.method, "GET");
  assert.equal(cred.test.url, "https://{site}/rest/api/3/myself");
  assert.deepEqual(cred.test.basicAuth, ["email", "token"]);
  assert.deepEqual(cred.test.hints.map((h: { status: number }) => h.status), [401, 404]);
});
