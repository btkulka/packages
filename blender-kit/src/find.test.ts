import { test } from "node:test";
import assert from "node:assert/strict";
import { findBlender, listBlenders, compareVersions, BlenderNotFound, type FindDeps } from "./find.js";

/** A fake Windows machine: a set of files and folders. */
function machine(files: string[], env: Record<string, string> = {}): FindDeps {
  const all = new Set<string>();
  const dirs = new Set<string>();
  for (const f of files) {
    const p = f.replace(/\\/g, "/");
    all.add(p);
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
    if (p.endsWith("/")) dirs.add(p.slice(0, -1));
  }
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/$/, "");
  return {
    env,
    platform: "win32",
    exists: (p) => all.has(norm(p)) || dirs.has(norm(p)),
    isDir: (p) => dirs.has(norm(p)),
    readdir: (p) => {
      const base = norm(p) + "/";
      const kids = new Set<string>();
      for (const x of [...all, ...dirs]) if (x.startsWith(base)) kids.add(x.slice(base.length).split("/")[0]!);
      return [...kids];
    },
  };
}

const BEN = [
  "D:/tools/blender/blender-5.2.4-windows-x64/blender.exe",
  "D:/tools/blender/blender-5.2.4-windows-x64/blender.crt/",
  "D:/tools/blender/blender-5.2.4-windows-x64/5.2/",
  "D:/tools/blender/blender-5.2.4.sha256",
  "D:/blender/blender.exe",
  "D:/blender/4.1/",
];

test("finds the newest working install and skips one without blender.crt", () => {
  const b = findBlender(machine(BEN));
  assert.equal(b.path, "D:/tools/blender/blender-5.2.4-windows-x64/blender.exe");
  assert.equal(b.version, "5.2");
  assert.equal(b.source, "search");
  const all = listBlenders(machine(BEN));
  const old = all.find((x) => x.path === "D:/blender/blender.exe")!;
  assert.equal(old.ok, false);
  assert.match(old.reason!, /blender\.crt/);
  assert.equal(old.version, "4.1");
});

test("prefers the newer of two working installs", () => {
  const m = machine([
    ...BEN,
    "D:/tools/blender42/blender-4.2.4-windows-x64/blender.exe",
    "D:/tools/blender42/blender-4.2.4-windows-x64/blender.crt/",
    "D:/tools/blender42/blender-4.2.4-windows-x64/4.2/",
  ]);
  assert.equal(findBlender(m).version, "5.2");
});

test("an env override wins, and one pointing at nothing is an error", () => {
  const m = machine([...BEN, "E:/b/blender.exe", "E:/b/blender.crt/", "E:/b/3.6/"], { BLENDER_PATH: "E:/b/blender.exe" });
  const b = findBlender(m);
  assert.equal(b.path, "E:/b/blender.exe");
  assert.equal(b.source, "BLENDER_PATH");
  assert.throws(() => findBlender(machine(BEN, { BLENDER: "E:/nope/blender.exe" })), BlenderNotFound);
});

test("falls back to PATH, and says what it skipped when nothing works", () => {
  const m = machine(["C:/bin/blender.exe", "C:/bin/blender.crt/"], { PATH: "C:/bin" });
  assert.equal(findBlender(m).source, "PATH");
  assert.throws(() => findBlender(machine(["D:/blender/blender.exe"])), /Skipped: D:\/blender\/blender\.exe/);
});

test("compareVersions orders numerically", () => {
  assert.ok(compareVersions("5.2", "4.10") > 0);
  assert.ok(compareVersions("4.10", "4.2") > 0);
  assert.equal(compareVersions("4.2", "4.2"), 0);
});
