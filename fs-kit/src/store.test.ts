import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { jsonStore, setFsKitLogger } from "./index.js";

const root = mkdtempSync(join(tmpdir(), "fs-kit-store-"));
after(() => rmSync(root, { recursive: true, force: true }));
setFsKitLogger(() => undefined);
let dir = "";
let n = 0;
beforeEach(() => {
  dir = join(root, `t${n++}`);
  mkdirSync(dir, { recursive: true });
});

interface Prefs {
  theme: string;
  tags: string[];
}
const fallback = (): Prefs => ({ theme: "night", tags: [] });

/** Writes from outside the store, with a modified time that's certainly new (some filesystems keep it to the second). */
function writeOutside(file: string, text: string, stepMs: number) {
  writeFileSync(file, text);
  const t = new Date(Date.now() + stepMs);
  utimesSync(file, t, t);
}

test("a missing file reads as the fallback, a fresh one each time, and is not created by reading", () => {
  const file = join(dir, "prefs.json");
  const s = jsonStore<Prefs>(file, { fallback });
  const a = s.read();
  a.tags.push("changed by the caller");
  assert.deepEqual(s.read(), { theme: "night", tags: [] });
  assert.equal(existsSync(file), false);
});

test("reads the parsed value from memory until the file changes on disk", () => {
  const file = join(dir, "prefs.json");
  let parsed = 0;
  const s = jsonStore<Prefs>(file, { fallback, revive: (raw) => (parsed++, raw as Prefs) });
  writeFileSync(file, JSON.stringify({ theme: "day", tags: ["a"] }));
  const first = s.read();
  assert.deepEqual(first, { theme: "day", tags: ["a"] });
  assert.equal(s.read(), first, "the same object, not a new parse");
  assert.equal(s.read(), first);
  assert.equal(parsed, 1);
  // An edit from outside (same length, so only the modified time says so).
  writeOutside(file, JSON.stringify({ theme: "dusk", tags: ["a"] }), 5000);
  assert.equal(s.read().theme, "dusk");
  assert.equal(parsed, 2);
});

test("write is atomic, leaves no temp file, and what it wrote is what the next read gives without parsing again", () => {
  const file = join(dir, "sub", "prefs.json");
  let parsed = 0;
  const s = jsonStore<Prefs>(file, { fallback, revive: (raw) => (parsed++, raw as Prefs), newline: true });
  const mine: Prefs = { theme: "day", tags: ["x"] };
  const kept = s.write(mine);
  assert.equal(readFileSync(file, "utf8"), '{\n  "theme": "day",\n  "tags": [\n    "x"\n  ]\n}\n');
  assert.deepEqual(readdirSync(join(dir, "sub")), ["prefs.json"]);
  // The caller's object isn't the cache: changing it afterwards changes nothing.
  mine.tags.push("later");
  assert.notEqual(kept, mine);
  const before = parsed;
  assert.deepEqual(s.read(), { theme: "day", tags: ["x"] });
  assert.equal(parsed, before);
});

test("update changes a copy in place or takes a returned value, and never the cached object before it's written", () => {
  const file = join(dir, "prefs.json");
  const s = jsonStore<Prefs>(file, { fallback });
  s.write({ theme: "day", tags: ["a"] });
  const cached = s.read();
  assert.throws(() =>
    s.update((p) => {
      p.tags.push("half");
      throw new Error("stop");
    }),
  );
  assert.deepEqual(cached.tags, ["a"]);
  assert.deepEqual(s.read().tags, ["a"]);
  assert.deepEqual(s.update((p) => void p.tags.push("b")).tags, ["a", "b"]);
  assert.deepEqual(s.update((p) => ({ ...p, theme: "dusk" })), { theme: "dusk", tags: ["a", "b"] });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { theme: "dusk", tags: ["a", "b"] });
  // On a missing file it starts from the fallback.
  const fresh = jsonStore<Prefs>(join(dir, "new.json"), { fallback });
  assert.deepEqual(fresh.update((p) => void (p.theme = "day")), { theme: "day", tags: [] });
});

test("a damaged file is set aside and read as the fallback, so an update can't wipe what was in it", () => {
  const file = join(dir, "prefs.json");
  const s = jsonStore<Prefs>(file, { fallback });
  writeFileSync(file, '{"theme": "da');
  assert.deepEqual(s.read(), { theme: "night", tags: [] });
  const aside = readdirSync(dir).filter((f) => f.startsWith("prefs.json.corrupt-"));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(dir, aside[0]), "utf8"), '{"theme": "da');
  s.update((p) => void p.tags.push("after"));
  assert.deepEqual(s.read().tags, ["after"]);
  assert.equal(readdirSync(dir).filter((f) => f.startsWith("prefs.json.corrupt-")).length, 1);
});

test("revive shapes what was parsed, a path function is asked every time, and forget goes back to disk", () => {
  let where = join(dir, "a.json");
  const s = jsonStore<Prefs>(() => where, { fallback, revive: (raw) => ({ ...fallback(), ...(raw as Partial<Prefs>) }) });
  writeFileSync(where, JSON.stringify({ theme: "day" }));
  assert.deepEqual(s.read(), { theme: "day", tags: [] });
  where = join(dir, "b.json");
  assert.equal(s.path(), where);
  assert.deepEqual(s.read(), { theme: "night", tags: [] }, "the other file is missing: the first one's value isn't served for it");
  where = join(dir, "a.json");
  const again = s.read();
  s.forget();
  assert.notEqual(s.read(), again);
  assert.deepEqual(s.read(), again);
});
