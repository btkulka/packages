// Runs Blender for real: only with BLENDER_KIT_LIVE=1 (and a working Blender). `sheet` needs Python with Pillow too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findBlender } from "./find.js";
import { runBlender } from "./run.js";
import { sheet } from "./ops.js";

const live = process.env.BLENDER_KIT_LIVE === "1";

test("live: a script's result line comes back, and sheet renders a cube", { skip: !live && "set BLENDER_KIT_LIVE=1" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "bk-live-"));
  try {
    findBlender();
    const script = join(dir, "cube.py");
    const obj = join(dir, "cube.obj").replace(/\\/g, "/");
    writeFileSync(
      script,
      [
        "import bpy, json, sys",
        "bpy.ops.wm.read_factory_settings(use_empty=True)",
        "bpy.ops.mesh.primitive_cube_add()",
        `bpy.ops.wm.obj_export(filepath=${JSON.stringify(obj)})`,
        "print('BLENDER_KIT_RESULT ' + json.dumps({'args': sys.argv[sys.argv.index('--') + 1:]}))",
      ].join("\n"),
    );
    const r = await runBlender(script, ["a", "b"], { timeoutMs: 120_000 });
    assert.deepEqual(r.result, { args: ["a", "b"] });
    assert.ok(existsSync(obj));
    const s = await sheet(obj, join(dir, "cube_sheet.jpg"), { size: 128 }, { timeoutMs: 300_000 });
    assert.equal(s.manifest.tris, 12);
    assert.ok(existsSync(s.out));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
