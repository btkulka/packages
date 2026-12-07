import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { autoTag, autoTagPending } from "./autotag.js";
import { openLibrary } from "./library.js";

function png(width: number, height: number, salt = 0) {
  const b = Buffer.alloc(64 + salt);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

const dir = mkdtempSync(join(tmpdir(), "image-library-autotag-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("autoTag tags what's new, writes the caption as an empty note, and doesn't send an item twice", async () => {
  writeFileSync(join(dir, "ufo.png"), png(800, 600));
  writeFileSync(join(dir, "amp.png"), png(800, 600, 1));
  const lib = openLibrary(DatabaseSync, join(dir, "lib.db"));
  const added = await lib.addPaths([dir]);
  const [ufo, amp] = ["ufo.png", "amp.png"].map((n) => lib.find(join(dir, n))!);
  lib.tagImages([ufo.id], ["sci-fi", "starred"]);
  lib.setNote(amp.id, "Ben's own note");
  assert.equal(added.added.length, 2);
  assert.equal(autoTagPending(lib), 2);

  const prompts: string[] = [];
  const ask = async (prompt: string) => {
    prompts.push(prompt);
    return "```json\n" + JSON.stringify({
      items: [
        { id: ufo.id, tags: ["UFO", "Sci-Fi", "starred", "glowing", "glowing."], caption: "A glowing flying saucer." },
        { id: amp.id, tags: ["speaker"], caption: "An amp." },
        { id: 9999, tags: ["nope"], caption: "Not asked about." },
      ],
    }) + "\n```";
  };
  const r = await autoTag(lib, { ask });
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /library's tags, most used first: sci-fi/);
  assert.doesNotMatch(prompts[0], /most used first:[^\n]*starred/);
  assert.match(prompts[0], new RegExp(`look at: .*ufo\\.png`));
  assert.deepEqual(r.tagged.find((t) => t.id === ufo.id)?.tags, ["ufo", "glowing"]);
  assert.equal(r.left, 0);
  assert.deepEqual(lib.find(ufo.id)?.tags.sort(), ["glowing", "sci-fi", "starred", "ufo"]);
  assert.equal((lib.db.prepare("SELECT note FROM images WHERE id = ?").get(ufo.id) as { note: string }).note, "A glowing flying saucer.");
  assert.equal((lib.db.prepare("SELECT note FROM images WHERE id = ?").get(amp.id) as { note: string }).note, "Ben's own note");

  const again = await autoTag(lib, { ask });
  assert.equal(again.tagged.length, 0);
  assert.equal(prompts.length, 1);
  const forced = await autoTag(lib, { ask, ids: [ufo.id], again: true, dryRun: true });
  assert.equal(forced.tagged.length, 1);
  lib.close();
});

test("autoTag stops on a reply that isn't JSON and keeps the items waiting", async () => {
  const lib = openLibrary(DatabaseSync, join(dir, "lib2.db"));
  await lib.addPaths([join(dir, "ufo.png")]);
  const r = await autoTag(lib, { ask: async () => "Sorry, I can't." });
  assert.ok(r.failed);
  assert.equal(r.tagged.length, 0);
  assert.equal(r.left, 1);
  lib.close();
});
