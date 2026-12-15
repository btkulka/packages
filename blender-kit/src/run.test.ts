import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blenderArgs, parseResults, bundledScriptPath, bundledScripts, RESULT_MARKER, tail } from "./run.js";
import { flags } from "./ops.js";

test("blenderArgs: background, factory startup, no audio, exit code on error, script args after --", () => {
  assert.deepEqual(blenderArgs("s.py", ["a", "--x", "1"]), [
    "-b", "--factory-startup", "-noaudio", "--python-exit-code", "1", "--python", "s.py", "--", "a", "--x", "1",
  ]);
  assert.deepEqual(blenderArgs("s.py", [], { factoryStartup: false, noAudio: false }), [
    "-b", "--python-exit-code", "1", "--python", "s.py", "--",
  ]);
});

test("parseResults reads only whole marker lines, in order, skipping bad JSON", () => {
  const out = [
    "Blender 5.2.4 LTS",
    `${RESULT_MARKER}{"op":"a","n":1}`,
    `  ${RESULT_MARKER}{"op":"indented"}`,
    `${RESULT_MARKER}{not json`,
    "WEBMODEL x tris 10 -> 5",
    `${RESULT_MARKER}{"op":"b"}\r`,
  ].join("\n");
  assert.deepEqual(parseResults(out), [{ op: "a", n: 1 }, { op: "b" }]);
});

test("flags: --name value pairs, booleans as 1, undefined and false dropped", () => {
  assert.deepEqual(flags({ tris: 16000, depth: undefined, rebake: true, draco: false, centre: "0,1,2" }), [
    "--tris", "16000", "--rebake", "1", "--centre", "0,1,2",
  ]);
});

test("bundled scripts are written once per content, and all carry a result line", () => {
  const dir = mkdtempSync(join(tmpdir(), "bk-test-"));
  try {
    for (const name of ["web_copy", "render_iso", "split_spin", "tool_web", "sheet_render", "sheet_compose"]) {
      assert.ok(bundledScripts().includes(name), name);
    }
    const p = bundledScriptPath("web_copy", dir);
    assert.ok(existsSync(p));
    assert.equal(bundledScriptPath("web_copy", dir), p);
    const text = readFileSync(p, "utf8");
    assert.match(text, /BLENDER_KIT_RESULT/);
    assert.match(text, /--rebake/);
    for (const name of ["render_iso", "split_spin", "tool_web", "sheet_render"]) {
      assert.match(readFileSync(bundledScriptPath(name, dir), "utf8"), /BLENDER_KIT_RESULT/, name);
    }
    assert.throws(() => bundledScriptPath("nope", dir), /No bundled script nope/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tail keeps the last lines of both streams", () => {
  const t = tail({ stdout: "a\nb\nc", stderr: "d\ne" }, 2);
  assert.equal(t, "d\ne");
});
