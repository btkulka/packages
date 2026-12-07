import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { describe, test } from "node:test";
import { backupDatabase, openDatabase } from "./index.js";
import { drivers, sandbox, scalar } from "./testing/drivers.js";

for (const { name, driver } of drivers) {
  describe(`backupDatabase (${name})`, () => {
    test("writes a dated copy once a day that opens on its own, and keeps the newest", (t) => {
      const box = sandbox(t);
      const db = box.track(openDatabase(driver, box.file("a.db")));
      db.exec("CREATE TABLE t (v INTEGER); INSERT INTO t VALUES (1), (2)");
      const dir = box.file("backups");
      const day = (d: string) => new Date(`${d}T12:00:00`);
      const first = backupDatabase(db, dir, { prefix: "habits", keep: 2, now: day("2026-11-25") });
      assert.ok(first?.endsWith("habits-2026-11-25.db"));
      assert.equal(backupDatabase(db, dir, { prefix: "habits", keep: 2, now: day("2026-11-25") }), null);
      db.exec("INSERT INTO t VALUES (3)");
      backupDatabase(db, dir, { prefix: "habits", keep: 2, now: day("2026-11-26") });
      backupDatabase(db, dir, { prefix: "habits", keep: 2, now: day("2026-11-27") });
      assert.deepEqual(readdirSync(dir).sort(), ["habits-2026-11-26.db", "habits-2026-11-27.db"]);
      const copy = box.track(openDatabase(driver, box.file("backups", "habits-2026-11-27.db")));
      assert.equal(scalar(copy, "SELECT count(*) FROM t"), 3);
    });
  });
}
