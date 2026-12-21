import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { APPLE_EPOCH_MS, appleDate, dateMs } from "./dates.js";

// 2025-03-01 12:00:00 UTC is 762,523,200 seconds after 2001-01-01.
const NOON = Date.UTC(2025, 2, 1, 12);

test("appleDate reads nanoseconds, as current macOS writes them", () => {
  assert.equal(appleDate(762_523_200_000_000_000n), NOON);
  // The same value as a number has lost its last digits, never a millisecond.
  assert.equal(appleDate(762_523_200_000_000_000), NOON);
  assert.equal(appleDate(762_523_200_123_456_789n), NOON + 123);
});

test("appleDate reads seconds, as old databases have them", () => {
  assert.equal(appleDate(762_523_200), NOON);
  assert.equal(appleDate(1), APPLE_EPOCH_MS + 1000);
});

test("an unset date is 0", () => {
  assert.equal(appleDate(0), 0);
  assert.equal(appleDate(0n), 0);
  assert.equal(appleDate(null), 0);
  assert.equal(appleDate(undefined), 0);
});

test("dateMs does the same in SQL, where the whole value is at hand", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE t (d INTEGER)");
    const insert = db.prepare("INSERT INTO t VALUES (?)");
    for (const d of [762_523_200_000_000_000n, 762_523_200n, 0n, null]) insert.run(d);
    const rows = db.prepare(`SELECT ${dateMs("d")} AS at FROM t ORDER BY rowid`).all() as { at: number | null }[];
    assert.deepEqual(
      rows.map((r) => r.at),
      [NOON, NOON, null, null],
    );
  } finally {
    db.close();
  }
});
