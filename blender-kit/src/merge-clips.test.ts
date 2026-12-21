import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeGlb, mergeClipsGlb, parseClipSpec, parseGlb, type Glb } from "./merge-clips.js";

/** A tiny GLB: nodes Hips (rest translation [0, hipsY, 0]) and LeftArm, and optional animations. */
function glb(hipsY: number, anims: { name: string; times: number[]; rot: number[]; hips?: number[] }[] = []): Glb {
  const parts: Buffer[] = [];
  let len = 0;
  const json: any = {
    asset: { version: "2.0" },
    nodes: [{ name: "Hips", translation: [0, hipsY, 0], children: [1] }, { name: "LeftArm", translation: [0, 0.3, 0] }, { name: "Extra" }],
    bufferViews: [],
    accessors: [],
    animations: [],
  };
  const push = (vals: number[], type: string) => {
    const b = Buffer.from(new Float32Array(vals).buffer);
    json.bufferViews.push({ buffer: 0, byteOffset: len, byteLength: b.length });
    parts.push(b);
    len += b.length;
    const comps = type === "SCALAR" ? 1 : type === "VEC3" ? 3 : 4;
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: 5126, count: vals.length / comps, type });
    return json.accessors.length - 1;
  };
  for (const a of anims) {
    const input = push(a.times, "SCALAR");
    const samplers = [{ input, output: push(a.rot, "VEC4"), interpolation: "LINEAR" }];
    const channels: any[] = [{ sampler: 0, target: { node: 1, path: "rotation" } }];
    // A translation track on LeftArm (bone length) that a cross-rig merge must drop.
    samplers.push({ input, output: push(a.times.flatMap(() => [0, 0.31, 0]), "VEC3"), interpolation: "LINEAR" });
    channels.push({ sampler: 1, target: { node: 1, path: "translation" } });
    if (a.hips) {
      samplers.push({ input, output: push(a.hips, "VEC3"), interpolation: "LINEAR" });
      channels.push({ sampler: 2, target: { node: 0, path: "translation" } });
    }
    json.animations.push({ name: a.name, samplers, channels });
  }
  const bin = Buffer.concat(parts);
  json.buffers = [{ byteLength: bin.length }];
  return parseGlb(encodeGlb(json, bin));
}

function floats(g: Glb, accessor: number): number[] {
  const acc = g.json.accessors[accessor];
  const view = g.json.bufferViews[acc.bufferView];
  const n = acc.count * (acc.type === "SCALAR" ? 1 : acc.type === "VEC3" ? 3 : 4);
  const off = g.bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  return Array.from(new Float32Array(g.bin.buffer.slice(off, off + n * 4)));
}

const walk = { name: "Walking", times: [0, 0.5, 1], rot: [0, 0, 0, 1, 0, 0.7, 0, 0.7, 0, 0, 0, 1], hips: [0, 1, 0, 0, 1, 0.5, 0, 1, 1] };
const chop = { name: "Charged_Axe_Chop", times: [0, 1], rot: [0, 0, 0, 1, 0.7, 0, 0, 0.7], hips: [0, 1, 0, 0.2, 1, 0.4] };

test("parseClipSpec: name=file, #index and #name", () => {
  assert.deepEqual(parseClipSpec("walk=a.glb"), { name: "walk", file: "a.glb", select: undefined });
  assert.deepEqual(parseClipSpec("chop=b.glb#2"), { name: "chop", file: "b.glb", select: 2 });
  assert.deepEqual(parseClipSpec("chop=b.glb#Charged_Axe_Chop"), { name: "chop", file: "b.glb", select: "Charged_Axe_Chop" });
  assert.throws(() => parseClipSpec("nofile"));
});

test("merges clips by bone name, keeps every keyframe, drops the rig's own clip", () => {
  const base = glb(1, [{ name: "bind", times: [0], rot: [0, 0, 0, 1] }]);
  const files: Record<string, Glb> = { "walk.glb": glb(1, [walk]), "pack.glb": glb(1, [walk, chop]) };
  const lines: string[] = [];
  const r = mergeClipsGlb(base, [
    { name: "walk", file: "walk.glb" },
    { name: "chop", file: "pack.glb", select: "Charged_Axe_Chop" },
    { name: "walk2", file: "pack.glb", select: 0 },
  ], { log: (l) => lines.push(l) }, (f) => files[f]!);
  const out = parseGlb(r.glb);
  assert.deepEqual(out.json.animations.map((a: any) => a.name), ["walk", "chop", "walk2"]);
  assert.deepEqual(r.clips.map((c) => c.keyframes), [3, 2, 3]);
  assert.deepEqual(r.clips.map((c) => c.channels), [3, 3, 3]);
  const w = out.json.animations[0];
  assert.deepEqual(floats(out, w.samplers[w.channels[0].sampler].output).map((v) => +v.toFixed(3)), walk.rot.map((v) => +v.toFixed(3)));
  assert.ok(lines.includes("clip walk: 3 channels, 3 keyframes"));
  assert.throws(() => mergeClipsGlb(base, [{ name: "x", file: "walk.glb", select: "Nope" }], {}, (f) => files[f]!), /no animation Nope/);
});

test("--inplace removes the Hips' horizontal drift and re-centres it on the rest pose", () => {
  const base = glb(1);
  const r = mergeClipsGlb(base, [{ name: "chop", file: "c.glb" }], { inplace: ["chop"] }, () => glb(1, [chop]));
  const out = parseGlb(r.glb);
  const a = out.json.animations[0];
  const hips = a.channels.find((c: any) => c.target.node === 0 && c.target.path === "translation");
  const v = floats(out, a.samplers[hips.sampler].output);
  // z drifted 0 -> 0.4 over the clip: removed, and the x/z mean is back at the rest (0).
  assert.ok(Math.abs(v[2]! - v[5]!) < 1e-6);
  assert.ok(Math.abs(v[0]! + v[3]!) < 1e-6);
  assert.equal(v[1], 1);
  assert.equal(r.clips[0]!.inplace, true);
});

/** An armature node over a root bone; `armRot` turns the armature, and an optional clip animates the root. */
function framed(armRot: number[], rootRot: number[], rootT: number[], clip?: { rot: number[]; t: number[] }): Glb {
  const json: any = {
    asset: { version: "2.0" },
    nodes: [{ name: "armature", rotation: armRot, children: [1] }, { name: "root", rotation: rootRot, translation: rootT, children: [2] }, { name: "hips", translation: [0, -0.03, 0.09] }],
    bufferViews: [],
    accessors: [],
    animations: [],
  };
  const parts: Buffer[] = [];
  let len = 0;
  const push = (vals: number[], type: string) => {
    const b = Buffer.from(new Float32Array(vals).buffer);
    json.bufferViews.push({ buffer: 0, byteOffset: len, byteLength: b.length });
    parts.push(b);
    len += b.length;
    json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: 5126, count: vals.length / (type === "SCALAR" ? 1 : type === "VEC3" ? 3 : 4), type });
    return json.accessors.length - 1;
  };
  if (clip) {
    const input = push([0], "SCALAR");
    json.animations.push({
      name: "idle",
      samplers: [{ input, output: push(clip.rot, "VEC4") }, { input, output: push(clip.t, "VEC3") }, { input, output: push([0.1, 0, 0, 0.995], "VEC4") }],
      channels: [{ sampler: 0, target: { node: 1, path: "rotation" } }, { sampler: 1, target: { node: 1, path: "translation" } }, { sampler: 2, target: { node: 2, path: "rotation" } }],
    });
  }
  const bin = Buffer.concat(parts);
  json.buffers = [{ byteLength: bin.length }];
  return parseGlb(encodeGlb(json, bin));
}

test("a clip under a turned armature (Meshy's Z-up quadruped library files) is re-expressed in the rig's frame", () => {
  const s = Math.SQRT1_2;
  // The rig: Y-up, root at hip height. The library clip: armature +90° about X, root −90° and its translation in Z-up.
  const base = framed([0, 0, 0, 1], [0, 0, 0, 1], [0, 0.37, -0.27]);
  const clip = framed([s, 0, 0, s], [-s, 0, 0, s], [0, -0.27, -0.37], { rot: [-s, 0, 0, s], t: [0, -0.27, -0.37] });
  const lines: string[] = [];
  const r = mergeClipsGlb(base, [{ name: "idle", file: "i.glb" }], { log: (l) => lines.push(l) }, () => clip);
  const out = parseGlb(r.glb);
  const a = out.json.animations[0];
  const track = (node: number, path: string) => floats(out, a.samplers[a.channels.find((c: any) => c.target.node === node && c.target.path === path).sampler].output).map((v) => +v.toFixed(4) + 0);
  assert.deepEqual(track(1, "rotation"), [0, 0, 0, 1]);
  assert.deepEqual(track(1, "translation"), [0, 0.37, -0.27]);
  // A child bone is relative to the root: untouched.
  assert.deepEqual(track(2, "rotation"), [0.1, 0, 0, 0.995]);
  assert.ok(lines.includes("clip idle: root re-expressed in the rig's armature frame"));
  // Same frames: nothing changes.
  const same = mergeClipsGlb(base, [{ name: "idle", file: "i.glb" }], {}, () => framed([0, 0, 0, 1], [0, 0, 0, 1], [0, 0.37, -0.27], { rot: [0, 0, 0, 1], t: [0, 0.4, -0.2] }));
  const o2 = parseGlb(same.glb);
  const a2 = o2.json.animations[0];
  assert.deepEqual(floats(o2, a2.samplers[a2.channels[1].sampler].output).map((v) => +v.toFixed(4)), [0, 0.4, -0.2]);
});

test("a clip from another rig keeps rotations and the Hips track scaled by the rest heights", () => {
  const base = glb(1.2);
  const r = mergeClipsGlb(base, [{ name: "walk", file: "w.glb" }], {}, () => glb(1, [walk]));
  const out = parseGlb(r.glb);
  const a = out.json.animations[0];
  assert.equal(r.clips[0]!.retargeted, true);
  assert.ok(Math.abs(r.clips[0]!.ratio! - 1.2) < 1e-9);
  // LeftArm's translation (the other rig's bone length) is dropped; rotation and Hips translation stay.
  assert.deepEqual(a.channels.map((c: any) => `${c.target.node}:${c.target.path}`), ["1:rotation", "0:translation"]);
  const hips = a.channels.find((c: any) => c.target.node === 0);
  assert.ok(Math.abs(floats(out, a.samplers[hips.sampler].output)[1]! - 1.2) < 1e-6);
});
