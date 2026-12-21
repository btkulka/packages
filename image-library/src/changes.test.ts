import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { openLibrary, type Library } from "./library.js";
import { normPath } from "./paths.js";

// The change log: two connections on one file stand for two processes (Benhäus and Gallery's MCP server).

/** Enough of a PNG for its size to be read. */
function png(salt = 0) {
  const b = Buffer.alloc(64 + salt);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(64, 16);
  b.writeUInt32BE(48, 20);
  return b;
}

let dir: string;
let file: string;
/** The window's connection, and another process's. */
let win: Library;
let mcp: Library;
let ids: number[];
const at = (...p: string[]) => normPath(join(dir, ...p));
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "image-library-changes-"));
  mkdirSync(join(dir, "art"));
  for (let i = 0; i < 4; i++) writeFileSync(join(dir, "art", `a${i}.png`), png(i));
  file = join(dir, "lib.db");
  win = openLibrary(DatabaseSync, file);
  mcp = openLibrary(DatabaseSync, file);
  const art = win.ensureCollectionPath("toejam > Art");
  ids = (await win.addPaths([join(dir, "art")], { collectionId: art.id })).added;
  assert.equal(ids.length, 4);
});

after(() => {
  win.close();
  mcp.close();
  rmSync(dir, { recursive: true, force: true });
});

test("nothing since now; another process's tag names its item, and data_version says to look", () => {
  const seq = win.changeSeq();
  assert.ok(seq > 0, "the library's own setup is in the log");
  assert.deepEqual(win.changesSince(seq), { seq, ids: [], lists: [], full: false });
  const v = win.dataVersion();
  mcp.tagImages([ids[0]], ["hero"]);
  assert.notEqual(win.dataVersion(), v);
  const c = win.changesSince(seq);
  assert.deepEqual(c.ids, [ids[0]]);
  assert.deepEqual([...c.lists].sort(), ["info", "tags"], "a new tag moves the tag list and the counts");
  assert.ok(c.seq > seq && !c.full);
  // A tag that's there already moves only the list's counts.
  mcp.tagImages([ids[1]], ["hero"]);
  assert.deepEqual(win.changesSince(c.seq), { seq: win.changeSeq(), ids: [ids[1]], lists: ["tags"], full: false });
});

test("a note, filing, a view: the note and filing name their items, a look isn't a change", () => {
  const seq = win.changeSeq();
  mcp.setNote(ids[2], "the good one");
  let c = win.changesSince(seq);
  assert.deepEqual([c.ids, c.lists], [[ids[2]], []]);
  const other = mcp.createCollection({ name: "Picks" });
  mcp.fileImages([ids[1], ids[3]], other.id, "move");
  c = win.changesSince(c.seq);
  assert.deepEqual(sorted(c.ids), sorted([ids[1], ids[3]]));
  assert.deepEqual([...c.lists].sort(), ["collections", "info"]);
  win.markViewed([ids[0]]);
  assert.deepEqual(win.changesSince(c.seq).ids, []);
});

test("a watched folder's file coming and going is logged with its item", async () => {
  const w = win.addWatch({ folder: join(dir, "art"), collectionId: win.resolveCollection("Art").id });
  let seq = win.changeSeq();
  writeFileSync(join(dir, "art", "new.png"), png(9));
  assert.equal(await win.onDiskChange(at("art", "new.png")), true);
  const added = win.find(at("art", "new.png"))!;
  let c = mcp.changesSince(seq);
  assert.deepEqual(c.ids, [added.id]);
  assert.deepEqual([...c.lists].sort(), ["collections", "info"], "filed into the watch's collection");
  unlinkSync(join(dir, "art", "new.png"));
  assert.equal(await win.onDiskChange(at("art", "new.png")), true);
  c = mcp.changesSince(c.seq);
  assert.deepEqual(c.ids, [added.id]);
  assert.deepEqual([...c.lists].sort(), ["collections", "info", "tags"], "gone missing: every count moves");
  seq = c.seq;
  // A scan that finds nothing new writes only the watch's last scan, which isn't a change.
  await win.scanWatch(w.id);
  assert.deepEqual(mcp.changesSince(seq), { seq, ids: [], lists: [], full: false });
  mcp.updateWatch(w.id, { recursive: false });
  assert.deepEqual(win.changesSince(seq).lists, ["watches"]);
});

test("renaming a tag names every item with it; taking items out names them through their tags and collections", () => {
  let seq = win.changeSeq();
  mcp.renameTag("hero", "lead");
  let c = win.changesSince(seq);
  assert.deepEqual(sorted(c.ids), sorted([ids[0], ids[1]]));
  assert.deepEqual(c.lists, ["tags"]);
  seq = c.seq;
  mcp.removeImages([ids[3]]);
  c = win.changesSince(seq);
  assert.deepEqual(c.ids, [ids[3]]);
  assert.deepEqual([...c.lists].sort(), ["collections", "info"]);
  // Deleting a collection names what was in it.
  seq = c.seq;
  mcp.deleteCollection(mcp.resolveCollection("Picks").id);
  c = win.changesSince(seq);
  assert.deepEqual(c.ids, [ids[1]]);
  assert.deepEqual([...c.lists].sort(), ["collections", "info"]);
});

test("a collection renamed moves the list; moved, everything; too many items, everything", () => {
  let seq = win.changeSeq();
  const art = mcp.resolveCollection("Art");
  mcp.updateCollection(art.id, { name: "Concept art" });
  assert.deepEqual(win.changesSince(seq), { seq: win.changeSeq(), ids: [], lists: ["collections"], full: false });
  seq = win.changeSeq();
  mcp.updateCollection(art.id, { parentId: null });
  assert.deepEqual(win.changesSince(seq), { seq: win.changeSeq(), ids: [], lists: [], full: true });
  seq = win.changeSeq();
  mcp.tagImages(ids.slice(0, 3), ["batch"]);
  assert.equal(win.changesSince(seq, { max: 2 }).full, true);
  assert.equal(win.changesSince(seq, { max: 3 }).ids.length, 3);
});

test("the log keeps the newest 1,000 (a day at most): a seq it's pruned past, or one from ahead, reads everything", () => {
  const old = win.changeSeq();
  for (let i = 0; i < 1300; i++) mcp.setNote(ids[0], `note ${i}`);
  const now = win.changeSeq();
  const rows = Number((win.db.prepare("SELECT count(*) n FROM changes").get() as { n: number }).n);
  assert.ok(rows <= 1256, `${rows} rows kept`);
  assert.equal(win.changesSince(old).full, true);
  assert.deepEqual(win.changesSince(now - 900), { seq: now, ids: [ids[0]], lists: [], full: false });
  assert.equal(win.changesSince(now + 5).full, true);
  // A day old: gone at the next prune.
  win.db.exec("UPDATE changes SET at = '2000-01-01T00:00:00.000Z'");
  do mcp.setNote(ids[0], `again ${win.changeSeq()}`);
  while (win.changeSeq() % 256 !== 0);
  assert.equal(Number((win.db.prepare("SELECT count(*) n FROM changes WHERE at < '2001'").get() as { n: number }).n), 0);
});

test("a file from before the log gets it on opening, and an older copy already running logs through it", async () => {
  const f = join(dir, "old.db");
  const first = openLibrary(DatabaseSync, f);
  const pic = (await first.addPaths([join(dir, "art", "a0.png")], { tags: ["kept"] })).added[0];
  first.close();
  // As the file was before the log: no table, no triggers, no lock on collections, schema version 5.
  const raw = new DatabaseSync(f);
  for (const r of raw.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'changes_%'").all() as { name: string }[]) raw.exec(`DROP TRIGGER ${r.name}`);
  raw.exec("DROP TABLE changes; ALTER TABLE collections DROP COLUMN locked; PRAGMA user_version = 5;");
  // An older copy of the package, running already: its statement was made before the triggers were there.
  raw.exec("PRAGMA foreign_keys = ON");
  const oldNote = raw.prepare("UPDATE images SET note = ? WHERE id = ?");
  const lib = openLibrary(DatabaseSync, f);
  try {
    assert.equal(Number((lib.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version), 7);
    assert.deepEqual(lib.search({}).items.map((r) => [r.id, r.tags]), [[pic, ["kept"]]], "what was there stays");
    const seq = lib.changeSeq();
    oldNote.run("from the old copy", pic);
    assert.deepEqual(lib.changesSince(seq).ids, [pic]);
  } finally {
    lib.close();
    raw.close();
  }
});
