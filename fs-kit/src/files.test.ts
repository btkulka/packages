import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { forgetText, onDamagedFile, readJsonFile, readText, renameRetry, setFsKitLogger, writeAtomic, writeJsonFile, writeText, type DamagedFile } from "./index.js";

const root = mkdtempSync(join(tmpdir(), "fs-kit-"));
after(() => rmSync(root, { recursive: true, force: true }));
let dir = "";
let n = 0;
beforeEach(() => {
  dir = join(root, `t${n++}`);
  mkdirSync(dir, { recursive: true });
  heard.length = 0;
});

const logged: string[] = [];
setFsKitLogger((m) => logged.push(m));
const heard: DamagedFile[] = [];
// Registered after a read at module load would have found damage: see the "before anyone listened" test.
const earlyFile = join(root, "early.json");
writeFileSync(earlyFile, "{");
readJsonFile(earlyFile);
const early: string[] = [];
const stopEarly = onDamagedFile((d) => early.push(d.path));
const seenByLater: string[] = [];
onDamagedFile((d) => (heard.push(d), seenByLater.push(d.path)));

/** Reports reach listeners a microtask after the read that found the damage. */
const settle = () => new Promise((r) => setTimeout(r, 0));

/** A rename that says EPERM `busy` times first, the way Windows does while antivirus holds the file. */
const busyRename = (busy: number) => (from: string, to: string) => {
  if (busy-- > 0) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
  renameSync(from, to);
};

test("writes through a temp file it doesn't leave behind, and reads its own write from the cache", () => {
  const file = join(dir, "settings.json");
  writeText(file, '{"a":1}');
  writeText(file, '{"a":2}');
  assert.equal(readFileSync(file, "utf8"), '{"a":2}');
  assert.equal(readText(file), '{"a":2}');
  assert.deepEqual(readdirSync(dir), ["settings.json"]);
});

test("a change made outside is read again (size or time moved); forgetText drops the cache", () => {
  const file = join(dir, "machine.json");
  writeText(file, "one");
  writeFileSync(file, "three");
  assert.equal(readText(file), "three");
  forgetText(file);
  forgetText();
  assert.equal(readText(file), "three");
  assert.throws(() => readText(join(dir, "nope")), /ENOENT/);
});

test("the rename is tried again while Windows says the file is busy", () => {
  const file = join(dir, "secrets.json");
  writeAtomic(file, "old");
  writeAtomic(file, "new", { rename: busyRename(3) });
  assert.equal(readFileSync(file, "utf8"), "new");
  assert.deepEqual(readdirSync(dir), ["secrets.json"]);
});

test("gives up after the timeout, leaving the old file whole and no temp file", () => {
  const file = join(dir, "secrets.json");
  writeAtomic(file, "old");
  const started = Date.now();
  assert.throws(() => writeAtomic(file, "new", { rename: busyRename(1000), timeoutMs: 300 }), /EPERM/);
  assert.ok(Date.now() - started >= 150);
  assert.equal(readFileSync(file, "utf8"), "old");
  assert.deepEqual(readdirSync(dir), ["secrets.json"]);
});

test("any other rename failure throws at once", () => {
  const started = Date.now();
  const enoent = () => {
    throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  };
  assert.throws(() => renameRetry("a", "b", { rename: enoent }), /ENOENT/);
  assert.ok(Date.now() - started < 100);
});

test("writeAtomic: bytes, a folder made with mkdir, a temp path given as the third argument", () => {
  const file = join(dir, "deep", "er", "blob.bin");
  writeAtomic(file, new Uint8Array([1, 2, 3]), { mkdir: true });
  assert.deepEqual([...readFileSync(file)], [1, 2, 3]);
  const named = join(dir, "x.txt");
  writeAtomic(named, "x", join(dir, "x.tmp"));
  assert.deepEqual(readdirSync(dir).sort(), ["deep", "x.txt"]);
  assert.throws(() => writeAtomic(join(dir, "missing", "f"), "x"), /ENOENT/);
});

test("readJsonFile: undefined (or the fallback) for a missing file, and nothing reported", async () => {
  assert.equal(readJsonFile(join(dir, "nope.json")), undefined);
  assert.deepEqual(readJsonFile(join(dir, "nope.json"), { tasks: [] }), { tasks: [] });
  await settle();
  assert.deepEqual(heard, []);
});

test("a cut-off file is moved aside, reported once, and reads as missing", async () => {
  const file = join(dir, "overrides.json");
  writeFileSync(file, '{"tools":{"nhi-dash":{"pinn');
  assert.deepEqual(readJsonFile(file, {}), {});
  const aside = readdirSync(dir).filter((x) => x.startsWith("overrides.json.corrupt-"));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(dir, aside[0]!), "utf8"), '{"tools":{"nhi-dash":{"pinn');
  await settle();
  assert.deepEqual(
    heard.map((d) => d.path),
    [file],
  );
  assert.equal(heard[0]!.movedTo, join(dir, aside[0]!));
  assert.ok(logged.some((l) => l.includes(file)));
  assert.equal(readJsonFile(file), undefined);
  await settle();
  assert.equal(heard.length, 1);
});

test("an empty file is damaged too, so the next write can't drop what was in it unnoticed", () => {
  const file = join(dir, "ui-state.json");
  writeFileSync(file, "");
  assert.equal(readJsonFile(file), undefined);
  assert.ok(readdirSync(dir).some((x) => x.startsWith("ui-state.json.corrupt-")));
});

test("what was found before anyone listened goes to the first listener only", async () => {
  await settle();
  assert.equal(early[0], earlyFile);
  assert.ok(!seenByLater.includes(earlyFile));
  stopEarly();
});

test("writeJsonFile: indent 2 by default, the folder made, a newline when asked, readable back", () => {
  const file = join(dir, "data", "globals.json");
  const text = writeJsonFile(file, { a: 1, b: [2] });
  assert.equal(text, '{\n  "a": 1,\n  "b": [\n    2\n  ]\n}');
  assert.equal(readFileSync(file, "utf8"), text);
  assert.deepEqual(readJsonFile(file), { a: 1, b: [2] });
  writeJsonFile(file, { a: 2 }, { indent: 0, newline: true });
  assert.equal(readFileSync(file, "utf8"), '{"a":2}\n');
  assert.throws(() => writeJsonFile(join(dir, "nope", "x.json"), 1, { mkdir: false }), /ENOENT/);
});
