import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { GITHUB_API_VERSION, GITHUB_ENV, githubFromEnv, hasGitHubAuth } from "./index.js";

test("githubFromEnv: the token from GITHUB_TOKEN, trimmed, a blank one left out", () => {
  assert.deepEqual(githubFromEnv({ GITHUB_TOKEN: " ghp_x \n", OTHER: "y" }), { token: "ghp_x" });
  assert.deepEqual(githubFromEnv({ GITHUB_TOKEN: "  " }), {});
  assert.deepEqual(githubFromEnv({}), {});
});

test("hasGitHubAuth: a token that isn't blank", () => {
  assert.equal(hasGitHubAuth({ token: "ghp_x" }), true);
  assert.equal(hasGitHubAuth({ token: "  " }), false);
  assert.equal(hasGitHubAuth({ token: null }), false);
  assert.equal(hasGitHubAuth({}), false);
});

test("package.json's Benhäus credential names the same field and variable, and tests GET /user with the Bearer token", () => {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
  const cred = pkg.benhaus.credential;
  assert.equal(cred.label, "GitHub");
  assert.deepEqual(Object.fromEntries(cred.fields.map((f: { name: string; env: string }) => [f.name, f.env])), GITHUB_ENV);
  assert.deepEqual(cred.fields.filter((f: { secret: boolean }) => f.secret).map((f: { name: string }) => f.name), ["token"]);
  assert.equal(cred.test.method, "GET");
  assert.equal(cred.test.url, "https://api.github.com/user");
  assert.equal(cred.test.headers.Authorization, "Bearer {token}");
  assert.equal(cred.test.headers["X-GitHub-Api-Version"], GITHUB_API_VERSION);
  assert.deepEqual(cred.test.expect, [200]);
});
