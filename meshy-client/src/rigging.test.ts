import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fakeMeshy, GLB, testClient } from "./fake-fetch.test.js";
import { animateBody, animationCredits, rigBody, rigResult } from "./index.js";
import { runRigOrAnimate } from "./cli/rig.js";
import type { MeshyCliIo } from "./cli/run.js";
import type { MeshyRunRecord } from "./cli/record.js";

const dirs: string[] = [];
after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

test("rigBody checks its input and sends Meshy's field names", () => {
  assert.deepEqual(rigBody({ inputTaskId: "t1", heightMeters: 1.6, skeletonTemplate: "mixamo" }), { input_task_id: "t1", height_meters: 1.6, skeleton_template: "mixamo" });
  assert.deepEqual(rigBody({ modelUrl: "data:model/gltf-binary;base64,AA" }), { model_url: "data:model/gltf-binary;base64,AA" });
  assert.throws(() => rigBody({}), /task id/);
  assert.throws(() => rigBody({ modelUrl: "http://x/a.glb" }), /https URL or a data URI/);
  assert.throws(() => rigBody({ inputTaskId: "t", heightMeters: -1 }), /negative/);
  assert.throws(() => rigBody({ inputTaskId: "t", animationType: "quadruped", skeletonTemplate: "mixamo" }), /biped rig only/);
  assert.throws(() => rigBody({ inputTaskId: "t", skeletonTemplate: "nope" as never }), /Unknown skeleton/);
});

test("animateBody: one id as action_id, several as action_ids, no repeats, at most 10", () => {
  assert.deepEqual(animateBody({ rigTaskId: "r", actionIds: [0] }), { rig_task_id: "r", action_id: 0 });
  assert.deepEqual(animateBody({ rigTaskId: "r", actionIds: [0, 12], fps: 30 }), { rig_task_id: "r", action_ids: [0, 12], post_process: { operation_type: "change_fps", fps: 30 } });
  assert.throws(() => animateBody({ rigTaskId: "r" }), /one of the two/);
  assert.throws(() => animateBody({ rigTaskId: "r", actionIds: [1, 1] }), /twice/);
  assert.throws(() => animateBody({ rigTaskId: "r", actionIds: [...Array(11).keys()] }), /At most 10/);
  assert.equal(animationCredits(1), 3);
  assert.equal(animationCredits(4), 12);
});

test("the client rigs, waits and answers the rigged GLB and its walk and run", async () => {
  const m = fakeMeshy();
  const c = testClient(m.fetch);
  const id = await c.rigging.create({ inputTaskId: "src-1", heightMeters: 1.6 });
  assert.equal(m.posts()[0]!.path, "/openapi/v1/rigging");
  const t = await c.rigging.wait(id, { intervalMs: 0 });
  const r = rigResult(t);
  assert.match(r.rigged_character_glb_url!, /Character_output\.glb/);
  assert.match(r.basic_animations!.walking_glb_url!, /Walking/);
  const a = await c.animations.create({ rigTaskId: id, actionIds: [0] });
  assert.equal(m.posts()[1]!.path, "/openapi/v1/animations");
  assert.deepEqual(m.posts()[1]!.body, { rig_task_id: id, action_id: 0 });
  const at = await c.animations.wait(a, { intervalMs: 0 });
  assert.equal(at.consumed_credits, 3);
});

function io(cwd: string, fetch: MeshyCliIo["fetch"]) {
  const out: string[] = [];
  const err: string[] = [];
  const cli: MeshyCliIo = { out: (l) => out.push(l), err: (l) => err.push(l), fetch, cwd, loadKey: async () => "msy_test", baseDelayMs: 0, pollIntervalMs: 0, pollMaxIntervalMs: 0 };
  return { cli, text: () => out.join("\n"), errors: () => err.join("\n") };
}

test("meshy-3d rig prints the plan without --yes, then rigs a GLB file and writes the files and a record", async () => {
  const d = await mkdtemp(join(tmpdir(), "meshy-rig-"));
  dirs.push(d);
  await writeFile(join(d, "hero.glb"), GLB);
  const m = fakeMeshy();
  const r = io(d, m.fetch);
  assert.equal(await runRigOrAnimate("rig", ["--model", "hero.glb", "--name", "hero", "--out", "o", "--height", "1.6"], r.cli), 2);
  assert.equal(m.posts().length, 0);
  assert.match(r.text(), /5 credits/);
  const r2 = io(d, m.fetch);
  assert.equal(await runRigOrAnimate("rig", ["--model", "hero.glb", "--name", "hero", "--out", "o", "--height", "1.6", "--yes"], r2.cli), 0, r2.errors());
  const body = m.posts()[0]!.body as Record<string, unknown>;
  assert.match(String(body.model_url), /^data:model\/gltf-binary;base64,/);
  assert.equal(body.height_meters, 1.6);
  const files = await readdir(join(d, "o"));
  for (const f of ["hero-rigged.glb", "hero-rigged.fbx", "hero-walking.glb", "hero-running.glb", "hero-rigged.meta.json"]) assert.ok(files.includes(f), f);
  const rec = JSON.parse(await readFile(join(d, "o", files.find((f) => f.startsWith("meshy-"))!), "utf8")) as MeshyRunRecord;
  assert.equal(rec.credits, 5);
  assert.equal(rec.jobs[0]!.aiModel, "rigging");
});

test("meshy-3d animate puts library actions on a rig", async () => {
  const d = await mkdtemp(join(tmpdir(), "meshy-anim-"));
  dirs.push(d);
  const m = fakeMeshy();
  const r = io(d, m.fetch);
  assert.equal(await runRigOrAnimate("animate", ["--rig", "rig-9", "--actions", "0,12", "--name", "hero", "--out", "o", "--yes"], r.cli), 0, r.errors());
  assert.deepEqual(m.posts()[0]!.body, { rig_task_id: "rig-9", action_ids: [0, 12] });
  assert.ok((await readdir(join(d, "o"))).includes("hero-anim.glb"));
  assert.match(r.text(), /6 credits/);
});
