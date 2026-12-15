import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fakeMeshy, testClient } from "./fake-fetch.test.js";
import { textTo3dBody, textTo3dCredits } from "./index.js";
import { runText } from "./cli/text.js";
import type { MeshyCliIo } from "./cli/run.js";
import type { MeshyRunRecord } from "./cli/record.js";

const dirs: string[] = [];
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

test("textTo3dBody: one call, texture_model when textured, Smart Topology polycount, Meshy's field names", () => {
  assert.deepEqual(textTo3dBody({ prompt: " an axe " }), { prompt: "an axe", ai_model: "latest", should_texture: true, texture_model: "meshy-7" });
  assert.deepEqual(textTo3dBody({ prompt: "an axe", aiModel: "meshy-t2.5", targetPolycount: 1500, texturePrompt: "worn wood" }), {
    prompt: "an axe",
    ai_model: "meshy-t2.5",
    should_texture: true,
    texture_model: "meshy-7",
    texture_prompt: "worn wood",
    target_polycount: 1500,
  });
  assert.equal(textTo3dBody({ prompt: "x", targetPolycount: 5000 }).should_remesh, true);
  assert.deepEqual(textTo3dBody({ prompt: "x", texture: false }), { prompt: "x", ai_model: "latest", should_texture: false });
  assert.throws(() => textTo3dBody({ prompt: "" }), /needs a prompt/);
  assert.throws(() => textTo3dBody({ prompt: "x".repeat(801) }), /up to 800/);
  assert.throws(() => textTo3dBody({ prompt: "x", aiModel: "meshy-t2.5", targetPolycount: 50_000 }), /100–30000/);
  assert.throws(() => textTo3dBody({ prompt: "x", aiModel: "meshy-t2.5", topology: "quad" }), /triangles only/);
  assert.throws(() => textTo3dBody({ prompt: "x", texture: false, texturePrompt: "y" }), /texture: true/);
  assert.equal(textTo3dCredits({ aiModel: "meshy-t2.5" }), 15);
  assert.equal(textTo3dCredits({ aiModel: "meshy-t2.5", texture: false }), 5);
  assert.equal(textTo3dCredits({}), 30);
  assert.equal(textTo3dCredits({ textureResolution: "8k" }), 35);
});

test("the client creates on v2, reads through /openapi/v2/tasks and lifts output to the top", async () => {
  const m = fakeMeshy();
  const c = testClient(m.fetch);
  const { task, glb } = await c.textTo3d.generate({ prompt: "an axe", aiModel: "meshy-t2.5" }, { intervalMs: 0 });
  assert.equal(m.posts()[0]!.path, "/openapi/v2/text-to-3d");
  assert.ok(m.calls.some((x) => x.path === `/openapi/v2/tasks/${task.id}`));
  assert.match(task.model_urls!.glb!, /model\.glb/);
  assert.equal(glb.length, 8);
});

test("meshy-3d text prints the plan without --yes, then makes each model with a meta file and a run record", async () => {
  const d = await mkdtemp(join(tmpdir(), "meshy-text-"));
  dirs.push(d);
  const m = fakeMeshy();
  const out: string[] = [];
  const io: MeshyCliIo = { out: (l) => out.push(l), err: (l) => out.push(l), fetch: m.fetch, cwd: d, loadKey: async () => "msy_test", baseDelayMs: 0, pollIntervalMs: 0, pollMaxIntervalMs: 0 };
  const args = ["--prompt", "an axe", "--name", "axe", "--prompt", "a pickaxe", "--name", "pickaxe", "--model", "meshy-t2.5", "--polycount", "1500", "--out", "tools"];
  assert.equal(await runText(args, io), 2);
  assert.match(out.join("\n"), /2 models, 30 credits/);
  assert.equal(m.posts().length, 0);
  assert.equal(await runText([...args, "--yes"], io), 0);
  assert.equal(m.posts().length, 2);
  const files = await readdir(join(d, "tools"));
  assert.ok(files.includes("axe.glb") && files.includes("pickaxe.meta.json"));
  const rec = JSON.parse(await readFile(join(d, "tools", files.find((f) => f.startsWith("meshy-"))!), "utf8")) as MeshyRunRecord;
  assert.equal(rec.jobs.length, 2);
});
