import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DX_ENV, dxFromEnv, hasDxAuth } from "./index.js";

test("dxFromEnv: the token from DX_API_TOKEN, trimmed, a blank one left out", () => {
  assert.deepEqual(dxFromEnv({ DX_API_TOKEN: " tok \n", OTHER: "y" }), { token: "tok" });
  assert.deepEqual(dxFromEnv({ DX_API_TOKEN: "  " }), {});
  assert.deepEqual(dxFromEnv({}), {});
});

test("hasDxAuth: a token that isn't blank", () => {
  assert.equal(hasDxAuth({ token: "tok" }), true);
  assert.equal(hasDxAuth({ token: " " }), false);
  assert.equal(hasDxAuth({ token: null }), false);
  assert.equal(hasDxAuth({}), false);
});

test("package.json's Benhäus credential names the same field and variable, and tests auth.whoami with the Bearer token", () => {
  const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
  const cred = pkg.benhaus.credential;
  assert.equal(cred.label, "DX");
  assert.deepEqual(Object.fromEntries(cred.fields.map((f: { name: string; env: string }) => [f.name, f.env])), DX_ENV);
  assert.deepEqual(cred.fields.filter((f: { secret: boolean }) => f.secret).map((f: { name: string }) => f.name), ["token"]);
  assert.equal(cred.test.method, "GET");
  assert.equal(cred.test.url, "https://api.getdx.com/auth.whoami");
  assert.equal(cred.test.headers.Authorization, "Bearer {token}");
  assert.deepEqual(cred.test.expect, [200]);
  // A 200 with ok: false still shows as working in Benhäus (its test looks at the status only); these hints say why.
  assert.deepEqual(cred.test.hints.filter((h: { status: number }) => h.status === 200).map((h: { match: string }) => h.match), ["invalid_auth", "not_authed"]);
});
