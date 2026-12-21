import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { test } from "node:test";
import { FULL_DISK_ACCESS_URL } from "@btkulka/macos-contacts";
import { chatDbPath, messagesRoot, openChatDb, probeAccess } from "./access.js";
import { driver, fixture } from "./testing/fixture.js";

test("the paths are Messages' own", () => {
  assert.equal(messagesRoot("/Users/ben"), "/Users/ben/Library/Messages".replaceAll("/", process.platform === "win32" ? "\\" : "/"));
  assert.match(chatDbPath("/Users/ben"), /Library[\\/]Messages[\\/]chat\.db$/);
});

test("probeAccess says yes to a database it can read", (t) => {
  const f = fixture(t);
  const probe = probeAccess(driver, f.path);
  assert.equal(probe.ok, true);
  assert.equal(probe.path, f.path);
  assert.equal(probe.error, undefined);
  assert.equal(probe.settingsUrl, FULL_DISK_ACCESS_URL);
});

test("probeAccess says why not, without throwing", (t) => {
  const f = fixture(t);
  const missing = probeAccess(driver, f.file("gone.db"));
  assert.equal(missing.ok, false);
  assert.match(missing.error ?? "", /ENOENT/);
  assert.equal(missing.denied, undefined);

  const other = f.file("other.db");
  const db = new driver(other);
  db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY)");
  db.close();
  const wrong = probeAccess(driver, other);
  assert.equal(wrong.ok, false);
  assert.match(wrong.error ?? "", /no such table/);
});

// chmod can't take a file away from its owner on Windows, or from root.
const canDeny = process.platform !== "win32" && process.getuid?.() !== 0;

test("a database the system won't let us read asks for Full Disk Access", { skip: !canDeny }, (t) => {
  const f = fixture(t);
  f.db.close();
  chmodSync(f.path, 0o000);
  try {
    const probe = probeAccess(driver, f.path);
    assert.equal(probe.ok, false);
    assert.equal(probe.denied, true);
    assert.match(probe.error ?? "", /needs Full Disk Access to read Messages/);
    assert.throws(() => openChatDb(driver, f.path), { code: "EACCES" });
  } finally {
    chmodSync(f.path, 0o600);
  }
});

test("openChatDb opens read-only", (t) => {
  const f = fixture(t);
  const db = openChatDb(driver, f.path);
  try {
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM chat").get() as { n: number }).n, 7);
    assert.throws(() => db.exec("DELETE FROM message"), /readonly/);
  } finally {
    db.close();
  }
});
