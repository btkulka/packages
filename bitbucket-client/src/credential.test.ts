import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BITBUCKET_ENV, bitbucketFromEnv, hasBitbucketAuth } from "./index.js";

test("bitbucketFromEnv: each field from its variable, trimmed, blanks left out", () => {
  assert.deepEqual(bitbucketFromEnv({ BITBUCKET_EMAIL: " ben@example.com ", BITBUCKET_API_TOKEN: "", OTHER: "x" }), { email: "ben@example.com" });
  assert.deepEqual(bitbucketFromEnv({ BITBUCKET_EMAIL: "a@b.c", BITBUCKET_API_TOKEN: "tok\n" }), { email: "a@b.c", token: "tok" });
  assert.deepEqual(bitbucketFromEnv({}), {});
});

test("hasBitbucketAuth: the email and the token both there", () => {
  assert.equal(hasBitbucketAuth({ email: "ben@example.com", token: "tok" }), true);
  assert.equal(hasBitbucketAuth({ email: "ben@example.com", token: "  " }), false);
  assert.equal(hasBitbucketAuth({ token: "tok" }), false);
  assert.equal(hasBitbucketAuth({ email: null, token: null }), false);
});

test("package.json's Benhäus credential names the same fields and variables, and tests /2.0/user with Basic auth", () => {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
  const cred = pkg.benhaus.credential;
  assert.equal(cred.label, "Bitbucket");
  assert.equal(cred.docs, "https://id.atlassian.com/manage-profile/security/api-tokens");
  assert.deepEqual(
    Object.fromEntries(cred.fields.map((f: { name: string; env: string }) => [f.name, f.env])),
    BITBUCKET_ENV,
  );
  const secret = cred.fields.filter((f: { secret: boolean }) => f.secret).map((f: { name: string }) => f.name);
  assert.deepEqual(secret, ["token"]);
  assert.equal(cred.test.method, "GET");
  assert.equal(cred.test.url, "https://api.bitbucket.org/2.0/user");
  assert.deepEqual(cred.test.basicAuth, ["email", "token"]);
});
