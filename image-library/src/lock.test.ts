import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { openLibrary, type Library } from "./library.js";
import { normPath } from "./paths.js";

/** Enough of a PNG for its size to be read. */
function png(salt = 0) {
  const b = Buffer.alloc(64 + salt);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(64, 16);
  b.writeUInt32BE(64, 20);
  return b;
}

let dir: string;
let lib: Library;
let open = false;
const at = (...p: string[]) => normPath(join(dir, ...p));

before(() => {
  dir = mkdtempSync(join(tmpdir(), "image-library-lock-"));
  for (const [i, f] of ["toejam/a.png", "game/art/b.png", "game/art/loose/c.png", "tpose/d.png", "game_art/e.png"].entries()) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), png(i));
  }
  lib = openLibrary(DatabaseSync, join(dir, "lib.db"));
  lib.setLockOpen(() => open);
});

after(() => {
  lib.close();
  rmSync(dir, { recursive: true, force: true });
});

test("a locked collection, what's in it and what's under its folder hide while the lock is closed", async () => {
  const toejam = lib.createCollection({ name: "toejam" });
  const game = lib.createCollection({ name: "game", locked: true });
  // Behind the lock while it's closed, game can't be named, even to put something in it.
  assert.throws(() => lib.createCollection({ name: "Art", parentId: game.id }), /No collection/);
  open = true;
  const art = lib.createCollection({ name: "Art", parentId: game.id, folder: at("game", "art") });
  const tpose = lib.createCollection({ name: "T-pose", parentId: game.id });
  lib.addWatch({ folder: at("tpose"), collectionId: tpose.id });
  open = false;
  assert.equal(art.underLock, true);
  assert.equal(art.locked, false);

  await lib.addPaths([at("toejam", "a.png")], { collectionId: toejam.id, tags: ["shared"] });
  await lib.addPaths([at("game", "art", "b.png")], { collectionId: art.id, tags: ["shared", "secret"] });
  // Not filed anywhere, but under Art's folder.
  await lib.addPaths([at("game", "art", "loose", "c.png")]);
  // Beside the folder, not in it: game_art isn't game/art.
  await lib.addPaths([at("game_art", "e.png")]);

  // Closed: only what isn't behind it.
  assert.deepEqual(lib.listCollections().map((c) => c.name), ["toejam"]);
  assert.deepEqual(lib.search().items.map((r) => r.name).sort(), ["a.png", "e.png"]);
  assert.equal(lib.find(at("game", "art", "b.png")), undefined);
  assert.equal(lib.find(at("game", "art", "loose", "c.png")), undefined);
  assert.throws(() => lib.resolveCollection("game"), /No collection/);
  assert.throws(() => lib.collection(game.id), /No collection/);
  assert.deepEqual(lib.listTags().map((t) => [t.name, t.count]).filter(([n]) => n !== "starred"), [["shared", 1]]);
  assert.equal(lib.listWatches().length, 0);
  assert.equal(lib.info().images, 2);
  assert.equal(lib.info().locked, 1);
  assert.equal(lib.info().lockOpen, false);
  assert.equal(lib.watchedFolders().length, 1);
  assert.equal(lib.facets().kinds.image, 2);
  assert.throws(() => lib.ids([at("game", "art", "b.png")]), /Not in the library/);

  // A watched folder still brings its files in and files them, closed or not.
  const scan = await lib.scanAll();
  assert.equal(scan.added, 1);
  assert.equal(lib.search().total, 2);

  // Open: everything, with the lock marked.
  open = true;
  assert.deepEqual(lib.listCollections().map((c) => [c.name, c.locked, c.underLock]), [["Art", false, true], ["game", true, false], ["T-pose", false, true], ["toejam", false, false]]);
  assert.equal(lib.search().total, 5);
  assert.equal(lib.collection(tpose.id).count, 1);
  assert.equal(lib.listWatches().length, 1);
  assert.equal(lib.listTags().find((t) => t.name === "secret")?.count, 1);

  // Unlocked for good: it shows closed too.
  lib.updateCollection(game.id, { locked: false });
  open = false;
  assert.equal(lib.search().total, 5);
  // And locked again while closed: gone at once.
  assert.equal(lib.updateCollection(game.id, { locked: true }).locked, true);
  assert.equal(lib.search().total, 2);
});

test("locking a collection logs as a change to everything", () => {
  const seq = lib.changeSeq();
  const c = lib.createCollection({ name: "Later" });
  const mid = lib.changeSeq();
  lib.updateCollection(c.id, { locked: true });
  assert.equal(lib.changesSince(mid).full, true);
  assert.equal(lib.changesSince(seq).full, true);
});
