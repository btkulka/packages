import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ChangeConflictError, changeLog, openDatabase } from "./index.js";
import { drivers, rows, sandbox, scalar } from "./testing/drivers.js";

const SCHEMA = `
  CREATE TABLE habits (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, goal REAL NOT NULL DEFAULT 1, days TEXT NOT NULL DEFAULT '[0,1]');
  CREATE TABLE checkins (id INTEGER PRIMARY KEY AUTOINCREMENT, habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE, date TEXT NOT NULL, value REAL NOT NULL DEFAULT 0, UNIQUE (habit_id, date));
  CREATE TABLE links (checkin_id INTEGER NOT NULL REFERENCES checkins(id) ON DELETE CASCADE, person INTEGER NOT NULL, PRIMARY KEY (checkin_id, person));
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE plain (v TEXT);
`;

for (const { name, driver } of drivers) {
  describe(`changeLog (${name})`, () => {
    const open = (t: Parameters<typeof sandbox>[0]) => {
      const box = sandbox(t);
      const db = box.track(openDatabase(driver, box.file("a.db")));
      db.exec(SCHEMA);
      return { db, log: changeLog(db, { tables: ["habits", "checkins", "links", "settings", "plain"] }) };
    };
    const state = (db: Parameters<typeof scalar>[0]) => ({
      habits: rows(db, "SELECT * FROM habits ORDER BY id"),
      checkins: rows(db, "SELECT * FROM checkins ORDER BY id"),
      links: rows(db, "SELECT * FROM links ORDER BY checkin_id, person"),
      settings: rows(db, "SELECT * FROM settings ORDER BY key"),
      plain: rows(db, "SELECT rowid, v FROM plain ORDER BY rowid"),
    });

    test("records a batch and undoes inserts, updates and deletes", (t) => {
      const { db, log } = open(t);
      db.exec("INSERT INTO habits (name, goal) VALUES ('Run', 3.11); INSERT INTO settings VALUES ('a', '{\"x\":1}')");
      const before = state(db);
      const { result, batch } = log.record("Edit things", () => {
        db.prepare("UPDATE habits SET goal = 5, days = '[2]' WHERE id = 1").run();
        db.prepare("INSERT INTO checkins (habit_id, date, value) VALUES (1, '2026-11-27', 2.5)").run();
        db.prepare("INSERT INTO links VALUES (1, 7)").run();
        db.prepare("UPDATE settings SET value = '{\"x\":2}' WHERE key = 'a'").run();
        db.prepare("INSERT INTO plain (v) VALUES ('hi')").run();
        return 42;
      });
      assert.equal(result, 42);
      assert.ok(batch);
      assert.equal(log.get(batch)?.changes, 5);
      assert.equal(log.get(batch)?.label, "Edit things");
      const undo = log.undo(batch);
      assert.deepEqual(state(db), before);
      assert.equal(log.get(batch)?.undoneBy, undo);
      assert.equal(log.get(undo)?.undoes, batch);
      assert.throws(() => log.undo(batch), ChangeConflictError);
    });

    test("an undo can be undone, restoring the batch's result", (t) => {
      const { db, log } = open(t);
      const { batch } = log.record("Add", () => db.exec("INSERT INTO habits (name) VALUES ('Read')"));
      const after = state(db);
      const undo = log.undo(batch!);
      assert.equal(scalar(db, "SELECT count(*) FROM habits"), 0);
      log.undo(undo);
      assert.deepEqual(state(db), after);
    });

    test("cascaded deletes come back with their parent", (t) => {
      const { db, log } = open(t);
      db.exec("INSERT INTO habits (name) VALUES ('Chore'); INSERT INTO checkins (habit_id, date, value) VALUES (1, '2026-11-01', 1), (1, '2026-11-02', 2); INSERT INTO links VALUES (1, 3), (2, 4)");
      const before = state(db);
      const { batch } = log.record("Delete habit", () => db.exec("DELETE FROM habits WHERE id = 1"));
      assert.equal(scalar(db, "SELECT count(*) FROM links"), 0);
      log.undo(batch!);
      assert.deepEqual(state(db), before);
    });

    test("refuses an undo when a row changed since, unless forced", (t) => {
      const { db, log } = open(t);
      db.exec("INSERT INTO habits (name) VALUES ('Meds')");
      const { batch } = log.record("Rename", () => db.exec("UPDATE habits SET name = 'Pills' WHERE id = 1"));
      log.record("Rename again", () => db.exec("UPDATE habits SET name = 'Vitamins' WHERE id = 1"));
      assert.throws(
        () => log.undo(batch!),
        (e: unknown) => e instanceof ChangeConflictError && e.rows.length === 1 && e.rows[0].table === "habits",
      );
      assert.equal(scalar(db, "SELECT name FROM habits"), "Vitamins");
      log.undo(batch!, { force: true });
      assert.equal(scalar(db, "SELECT name FROM habits"), "Meds");
    });

    test("a batch that changes nothing is not kept; no-op updates and writes outside record are not logged", (t) => {
      const { db, log } = open(t);
      db.exec("INSERT INTO habits (name) VALUES ('Water')");
      const { batch } = log.record("Nothing", () => db.exec("UPDATE habits SET name = 'Water'"));
      assert.equal(batch, null);
      assert.equal(scalar(db, "SELECT count(*) FROM change_log"), 0);
      assert.equal(scalar(db, "SELECT count(*) FROM change_batches"), 0);
    });

    test("nested record calls join the outer batch; a throw rolls the batch back", (t) => {
      const { db, log } = open(t);
      const { batch } = log.record("Outer", () => {
        db.exec("INSERT INTO habits (name) VALUES ('A')");
        const inner = log.record("Inner", () => db.exec("INSERT INTO habits (name) VALUES ('B')"));
        return inner.batch;
      });
      assert.equal(log.get(batch!)?.changes, 2);
      assert.equal(log.list().length, 1);
      assert.throws(() =>
        log.record("Boom", () => {
          db.exec("INSERT INTO habits (name) VALUES ('C')");
          throw new Error("boom");
        }),
      );
      assert.equal(scalar(db, "SELECT count(*) FROM habits"), 2);
      assert.equal(log.list().length, 1);
    });

    test("list is newest first and prune drops old batches", (t) => {
      const { db, log } = open(t);
      const a = log.record("One", () => db.exec("INSERT INTO habits (name) VALUES ('A')")).batch!;
      const b = log.record("Two", () => db.exec("INSERT INTO habits (name) VALUES ('B')")).batch!;
      assert.deepEqual(
        log.list().map((x) => x.id),
        [b, a],
      );
      db.prepare("UPDATE change_batches SET at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(a);
      assert.equal(log.prune("2025-01-01T00:00:00.000Z"), 1);
      assert.deepEqual(
        log.list().map((x) => x.id),
        [b],
      );
      assert.equal(scalar(db, "SELECT count(*) FROM change_log"), 1);
    });

    test("calling changeLog again (a new column) remakes the triggers", (t) => {
      const { db } = open(t);
      db.exec("ALTER TABLE habits ADD COLUMN tag TEXT NOT NULL DEFAULT ''");
      const log = changeLog(db, { tables: ["habits"] });
      db.exec("INSERT INTO habits (name, tag) VALUES ('A', 'x')");
      const { batch } = log.record("Tag", () => db.exec("UPDATE habits SET tag = 'y'"));
      log.undo(batch!);
      assert.equal(scalar(db, "SELECT tag FROM habits"), "x");
    });
  });
}
