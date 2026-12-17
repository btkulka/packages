// Motes in node, no WebGL: the Points' buffers are driven frame by frame and checked against the field underneath.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createMotes, motePreset } from "./motes.js";
import { MOTE_PRESETS } from "../core/flow.js";

const run = (m: ReturnType<typeof createMotes>, frames: number, focus = { x: 0, y: 0, z: 0 }, night = 1) => {
  for (let f = 0; f < frames; f++) m.update(1 / 60, focus, night);
};
const attr = (m: ReturnType<typeof createMotes>, name: string) => (m.points.geometry.getAttribute(name) as THREE.BufferAttribute).array as Float32Array;
const lit = (m: ReturnType<typeof createMotes>) => Array.from(attr(m, "alpha")).filter((a) => a > 0).length;

test("one Points, added to the scene, one vertex per mote; dispose removes it", () => {
  const scene = new THREE.Scene();
  const m = createMotes(scene, { kind: "snow" });
  assert.ok(m.points instanceof THREE.Points);
  assert.equal(scene.children.length, 1);
  assert.equal(m.points.geometry.getAttribute("position").count, MOTE_PRESETS.snow.count);
  assert.equal((m.points.material as THREE.ShaderMaterial).blending, THREE.NormalBlending);
  const ff = createMotes(scene, { kind: "fireflies", count: 40 });
  assert.equal(ff.field.count, 40);
  assert.equal((ff.points.material as THREE.ShaderMaterial).blending, THREE.AdditiveBlending);
  assert.ok("ADDITIVE" in (ff.points.material as THREE.ShaderMaterial).defines);
  m.dispose();
  ff.dispose();
  assert.equal(scene.children.length, 0);
});

test("motes stay in the box round the focus, above the ground, and follow it; no per-frame buffers", () => {
  const scene = new THREE.Scene();
  const m = createMotes(scene, { kind: "fireflies", radius: 6, height: 2, groundAt: (x, z) => 0.1 * x - 0.05 * z });
  const pos = attr(m, "position");
  for (let f = 0; f < 200; f++) {
    const focus = { x: f * 0.05, y: 3, z: -f * 0.02 };
    m.update(1 / 60, focus, 1);
    for (let i = 0; i < m.field.count; i++) {
      const x = pos[i * 3]!, y = pos[i * 3 + 1]!, z = pos[i * 3 + 2]!;
      assert.ok(Math.abs(x - focus.x) <= 6.001 && Math.abs(z - focus.z) <= 6.001, `mote ${i} at ${x}, ${z}`);
      const g = 0.1 * x - 0.05 * z;
      assert.ok(y >= g - 1e-3 && y <= g + 2.001, `height ${y - g}`);
    }
  }
  assert.equal(attr(m, "position"), pos, "the same buffer every frame");
  m.dispose();
});

test("fireflies glow at night and thin out by day (dayKeep); snow shows all day", () => {
  const scene = new THREE.Scene();
  const night = createMotes(scene, { kind: "fireflies", seed: 9 });
  const day = createMotes(scene, { kind: "fireflies", seed: 9 });
  const never = createMotes(scene, { kind: "fireflies", seed: 9, dayKeep: 0 });
  run(night, 90, undefined, 1);
  run(day, 90, undefined, 0);
  run(never, 90, undefined, 0);
  assert.ok(lit(night) > 60, `night ${lit(night)}`);
  assert.ok(lit(day) > 0 && lit(day) < lit(night) * 0.25, `day ${lit(day)} vs night ${lit(night)}`);
  assert.equal(lit(never), 0);
  const maxA = (m: ReturnType<typeof createMotes>) => Math.max(...attr(m, "alpha"));
  assert.ok(maxA(day) <= 0.12 * 1.06 + 1e-6, "day survivors are dimmed");
  const snowDay = createMotes(scene, { kind: "snow", seed: 9 });
  const snowNight = createMotes(scene, { kind: "snow", seed: 9 });
  run(snowDay, 90, undefined, 0);
  run(snowNight, 90, undefined, 1);
  assert.deepEqual(attr(snowDay, "alpha"), attr(snowNight, "alpha"));
  assert.ok(lit(snowDay) > 150);
});

test("the mask hides motes where it is 0 (fireflies only over the woods)", () => {
  const scene = new THREE.Scene();
  const m = createMotes(scene, { kind: "fireflies", radius: 8, mask: (x) => (x > 0 ? 1 : 0) });
  run(m, 90);
  const pos = attr(m, "position"), a = attr(m, "alpha");
  let east = 0;
  for (let i = 0; i < m.field.count; i++) {
    if (pos[i * 3]! <= 0) assert.equal(a[i], 0);
    else if (a[i]! > 0) east++;
  }
  assert.ok(east > 10);
});

test("same seed, same frames: deterministic on every client", () => {
  const scene = new THREE.Scene();
  const a = createMotes(scene, { kind: "embers", seed: 77 });
  const b = createMotes(scene, { kind: "embers", seed: 77 });
  const c = createMotes(scene, { kind: "embers", seed: 78 });
  for (let f = 0; f < 60; f++) for (const m of [a, b, c]) m.update(0.02, { x: f * 0.1, y: 0, z: 0 }, 0.7);
  assert.deepEqual(attr(a, "position"), attr(b, "position"));
  assert.deepEqual(attr(a, "color"), attr(b, "color"));
  assert.notDeepEqual(attr(a, "position"), attr(c, "position"));
});

test("motePreset: colour, blink and count overrides", () => {
  const p = motePreset({ kind: "fireflies", color: ["#80ff80", 0x204020], blink: 0.8, count: 12 });
  assert.equal(p.count, 12);
  assert.equal(p.twinkle, 0.8);
  assert.equal(p.palette.length, 2);
  assert.deepEqual(p.palette[0]!.map(Math.round), [128, 255, 128]);
  assert.deepEqual(p.palette[1]!.map(Math.round), [32, 64, 32]);
  assert.equal(p.wind, MOTE_PRESETS.fireflies.wind);
  assert.deepEqual(motePreset({ kind: "snow", color: "white" }).palette.map((c) => c.map(Math.round)), [[255, 255, 255]]);
  assert.deepEqual(motePreset().palette, MOTE_PRESETS.fireflies.palette);
});

test("colours come from the palette (whitened only on the brightest motes)", () => {
  const scene = new THREE.Scene();
  const m = createMotes(scene, { kind: "fireflies", color: "#00ff00", blink: 0 });
  run(m, 60);
  const col = attr(m, "color"), a = attr(m, "alpha");
  for (let i = 0; i < m.field.count; i++) {
    if (!(a[i]! > 0)) continue;
    assert.ok(col[i * 3 + 1]! >= 0.999);
    if (a[i]! <= 0.7) assert.ok(col[i * 3]! < 1e-6 && col[i * 3 + 2]! < 1e-6);
  }
});
