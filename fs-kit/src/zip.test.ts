import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { zipCommand, zipFolder, zippedFile } from "./zip.js";

const hasZip = (() => {
  try {
    execFileSync(process.platform === "win32" ? zipCommand("x.zip", "x").cmd : "zip", [process.platform === "win32" ? "--version" : "-v"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

function folder(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), "fs-kit-zip-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "Jane Doe - 2026-12-18 (JSON)");
  mkdirSync(join(dir, "attachments", "12"), { recursive: true });
  writeFileSync(join(dir, "messages.json"), JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ n: i, text: "hello again" }))));
  writeFileSync(join(dir, "attachments", "12", "IMG_1.jpeg"), Buffer.alloc(4096, 7));
  writeFileSync(join(dir, ".DS_Store"), "x");
  return { root, dir };
}

test("zipCommand: the folder by name, media stored, Finder's litter left out", () => {
  assert.deepEqual(zipCommand("/x/out.zip", "Jane", ["jpg", ".mov"], "darwin"), { cmd: "zip", args: ["-r", "-X", "-n", ".jpg:.mov", "/x/out.zip", "Jane", "-x", "*.DS_Store"] });
  assert.deepEqual(zipCommand("C:\\x\\out.zip", "Jane", [], "win32"), { cmd: win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), args: ["-a", "-c", "-v", "--exclude", ".DS_Store", "-f", "C:\\x\\out.zip", "Jane"] });
});

test("zippedFile counts files, not folders", () => {
  assert.equal(zippedFile("  adding: Jane/attachments/12/IMG_1.jpeg (stored 0%)", "darwin"), "Jane/attachments/12/IMG_1.jpeg");
  assert.equal(zippedFile("  adding: Jane/messages.json (deflated 96%)", "darwin"), "Jane/messages.json");
  assert.equal(zippedFile("  adding: Jane/attachments/ (stored 0%)", "darwin"), null);
  assert.equal(zippedFile("a Jane/messages.json", "win32"), "Jane/messages.json");
  assert.equal(zippedFile("a Jane/", "win32"), null);
});

test("zipFolder writes the archive and counts what went in", { skip: hasZip ? false : "no zip tool here" }, async (t) => {
  const { root, dir } = folder(t);
  const seen: number[] = [];
  const out = join(root, "Jane.zip");
  const result = await zipFolder(dir, out, { onProgress: (n) => seen.push(n) });
  assert.equal(result.path, out);
  assert.equal(result.files, 2);
  assert.deepEqual(seen, [1, 2]);
  // The photo is stored, so the archive outweighs it; bsdtar on Windows deflates everything.
  assert.ok(result.bytes > (process.platform === "win32" ? 0 : 4096) && existsSync(out));
  if (process.platform !== "win32") {
    const listing = execFileSync("unzip", ["-l", out], { encoding: "utf8" });
    assert.match(listing, /Jane Doe - 2026-12-18 \(JSON\)\/messages\.json/);
    assert.doesNotMatch(listing, /DS_Store/);
  }
  await assert.rejects(zipFolder(dir, out), /already there/);
});

test("zipFolder refuses what isn't a folder, and a stop leaves nothing", { skip: hasZip ? false : "no zip tool here" }, async (t) => {
  const { root, dir } = folder(t);
  await assert.rejects(zipFolder(join(root, "nope"), join(root, "a.zip")), /isn't a folder/);
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(zipFolder(dir, join(root, "b.zip"), { signal: stop.signal }), /Stopped/);
  assert.equal(existsSync(join(root, "b.zip")), false);
});
