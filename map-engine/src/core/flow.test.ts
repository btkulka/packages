// fixtures/starfall-motes-seed-*.json: Starfall's own world/noise.ts and render/Stillfall.ts run under its tsx
// (fixtures/dump-starfall-motes.mts). Screen mode must reproduce Stillfall's motes exactly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FLOW, MOTE_PRESETS, createMoteField, flowAngle, mulberry32, valueNoise3, type MoteKind } from "./flow.js";

const load = (seed: number) => JSON.parse(readFileSync(new URL(`../../../fixtures/starfall-motes-seed-${seed}.json`, import.meta.url), "utf8"));
const FIXTURES = [load(1), load(4242)];

test("valueNoise3 matches Starfall's bit for bit", () => {
  for (const fx of FIXTURES) for (const [x, y, z, s, cell, want] of fx.noise3) assert.equal(valueNoise3(x, y, z, s, cell), want);
});

test("valueNoise3: continuous in time, in [0, 1]", () => {
  let prev = valueNoise3(10, 20, 0, 7, 24);
  for (let t = 0.01; t < 100; t += 0.01) {
    const v = valueNoise3(10, 20, t, 7, 24);
    assert.ok(v >= 0 && v <= 1);
    assert.ok(Math.abs(v - prev) < 0.01, `jump at t=${t}`);
    prev = v;
  }
});

test("MOTE_PRESETS are Starfall's weathers", () => {
  for (const fx of FIXTURES) for (const k of ["fireflies", "snow", "embers"] as MoteKind[]) assert.deepEqual(MOTE_PRESETS[k], fx.weathers[k].preset);
});

for (const fx of FIXTURES) {
  for (const k of ["fireflies", "snow", "embers"] as MoteKind[]) {
    test(`screen mode reproduces Stillfall's ${k}, seed ${fx.seed}: same births, same frames`, () => {
      const w = fx.weathers[k];
      const field = createMoteField({ preset: k, seed: fx.seed, mode: "screen", width: w.bw, height: w.bh });
      const snap = (i: number) => [field.x[i], field.y[i], field.vx[i], field.vy[i], field.size[i], field.maxLife[i], field.life[i], field.phase[i], field.twinkleRate[i], field.colorT[i]];
      const check = (motes: number[][], at: string) => {
        motes.forEach((m, i) => assert.deepEqual(snap(i), m, `${at} mote ${i}`));
      };
      check(w.frames[0].motes, "birth");
      let next = 1;
      for (let f = 0; f < 120; f++) {
        field.step(w.dts[f % w.dts.length] / 1000);
        const fr = w.frames[next];
        if (fr && fr.frame === f) {
          check(fr.motes, `frame ${f}`);
          fr.brightness.forEach((b: number, i: number) => assert.equal(field.brightness(i), b, `brightness ${i}`));
          next++;
        }
      }
      assert.equal(next, w.frames.length);
      assert.equal(field.time, w.simTime);
    });
  }
}

test("flowAngle: two octaves, the fine one scaled by turbulence", () => {
  const a = flowAngle(12, 34, 5, 1, 3);
  const n = valueNoise3(12 * 0.6, 34 * 0.6, 5 * 1.6, 3, 24) * 0.65 + valueNoise3(12 * 2.4 + 100, 34 * 2.4, 5 * 4.8 + 50, 3 + 9173, 24) * 0.35;
  assert.equal(a, n * Math.PI * 4);
  assert.notEqual(flowAngle(12, 34, 5, 2, 3), a);
  assert.equal(flowAngle(12, 34, 5, 1, 3, { ...FLOW, broadWeight: 1, fineWeight: 0 }), valueNoise3(7.2, 20.4, 8, 3, 24) * Math.PI * 4);
});

test("mulberry32 is deterministic", () => {
  const a = mulberry32(99), b = mulberry32(99);
  for (let i = 0; i < 50; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
  }
});

test("world mode: same seed same motes; motes stay in the box around a moving centre", () => {
  const make = () => createMoteField({ preset: "snow", seed: 5, radius: 100, boxHeight: 60 });
  const a = make(), b = make();
  assert.equal(a.count, 280);
  for (let f = 0; f < 400; f++) {
    const cx = f * 3, cy = -f * 1.5;
    a.setCenter(cx, cy);
    b.setCenter(cx, cy);
    a.step(1 / 60);
    b.step(1 / 60);
    for (let i = 0; i < a.count; i++) {
      assert.ok(a.x[i]! >= cx - 100 && a.x[i]! <= cx + 100, `x ${a.x[i]} around ${cx}`);
      assert.ok(a.y[i]! >= cy - 100 && a.y[i]! <= cy + 100);
      assert.ok(a.h[i]! >= 0 && a.h[i]! <= 60);
    }
  }
  assert.deepEqual(a.x, b.x);
  assert.deepEqual(a.h, b.h);
  // A jump far away wraps everything in at once.
  a.setCenter(1e5, -1e5);
  a.step(1 / 60);
  for (let i = 0; i < a.count; i++) assert.ok(Math.abs(a.x[i]! - 1e5) <= 100 && Math.abs(a.y[i]! + 1e5) <= 100);
});

test("world mode: snow falls, embers rise, fireflies coast", () => {
  const meanH = (k: MoteKind) => {
    const f = createMoteField({ preset: k, seed: 2, boxHeight: 1e6, radius: 1e6 });
    // Fresh births only (no rebirths): start them all mid-box, let them run a second.
    for (let i = 0; i < f.count; i++) f.h[i] = 5e5;
    const life0 = Float64Array.from(f.life);
    for (let s = 0; s < 60; s++) f.step(1 / 60);
    let sum = 0, n = 0;
    for (let i = 0; i < f.count; i++) {
      if (f.life[i]! < life0[i]!) continue; // reborn during the second
      sum += f.h[i]! - 5e5;
      n++;
    }
    assert.ok(n > f.count / 2);
    return sum / n;
  };
  assert.ok(meanH("snow") < -10);
  assert.ok(meanH("embers") > 10);
  // Inertia: one step of force moves a mote far less than its coasting does.
  const f = createMoteField({ preset: "fireflies", seed: 3, radius: 1e6, boxHeight: 1e6, count: 1 });
  f.step(0.016);
  const v1 = Math.hypot(f.vx[0]!, f.vy[0]!);
  for (let s = 0; s < 30; s++) f.step(0.016);
  assert.ok(Math.hypot(f.vx[0]!, f.vy[0]!) > v1 * 0.5 || v1 < 1, "velocity carries over");
});

test("step: dt ≤ 0 does nothing; long frames clamp to maxDt; count override", () => {
  const f = createMoteField({ preset: "embers", seed: 1, count: 7 });
  assert.equal(f.count, 7);
  const x0 = Float64Array.from(f.x);
  f.step(0);
  f.step(-1);
  f.step(NaN);
  assert.deepEqual(f.x, x0);
  assert.equal(f.time, 0);
  f.step(10);
  assert.equal(f.time, 0.05);
  for (let i = 0; i < f.count; i++) {
    const b = f.brightness(i);
    assert.ok(b >= 0 && b <= 1.06);
    assert.ok(MOTE_PRESETS.embers.palette.includes(f.color(i)));
  }
});
