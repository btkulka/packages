import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GUST, WIND, nightFactor, windAt, windFrom, windGust, windPhase, windSwing } from "./index.js";

// fixtures/starfall-fx-seed-1.json: Starfall's own world/wind.ts, run under its tsx (fixtures/dump-starfall-fx.mts).
const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/starfall-fx-seed-1.json", import.meta.url), "utf8"));

test("WIND and windPhase match Starfall's bit for bit", () => {
  assert.deepEqual(WIND, fixture.wind.WIND);
  for (const [x, y, t, j, want] of fixture.wind.phase) assert.equal(windPhase(x, y, t, j), want);
});

test("windPhase: travels speed loops a second, spatial cycles a tile downwind, stays in [0, 1)", () => {
  assert.ok(Math.abs(((windPhase(0, 0, 1, 0) - windPhase(0, 0, 0, 0) + 1) % 1) - WIND.speed) < 1e-9);
  assert.ok(Math.abs(((windPhase(WIND.dirX, WIND.dirY, 0, 0) - windPhase(0, 0, 0, 0) + 1) % 1) - WIND.spatial) < 1e-9);
  for (let t = 0; t < 30; t += 0.37) {
    const p = windPhase(t * 3 - 40, 17 - t, t, (t * 7) % 1);
    assert.ok(p >= 0 && p < 1);
  }
});

test("windGust is the sway shader's gust field: in [0, 1], travelling along the wind", () => {
  for (let i = 0; i < 400; i++) {
    const g = windGust(i * 0.7 - 100, i * 1.3 - 200, i * 0.11);
    assert.ok(g >= 0 && g <= 1);
  }
  // The shader's own expression, written out.
  const x = 12.5, z = -7.25, t = 3.3;
  const along = x * WIND.dirX + z * WIND.dirY, across = -x * WIND.dirY + z * WIND.dirX;
  const want = 0.5 + 0.5 * Math.sin(along * 0.33 - t * 0.85) * Math.sin(across * 0.21 + t * 0.27 + 1.7);
  assert.ok(Math.abs(windGust(x, z, t) - want) < 1e-12);
  // A band moves alongSpeed / along units downwind per second: the along-factor repeats there.
  const dt = 0.5, shift = (GUST.alongSpeed * dt) / GUST.along;
  const a = Math.sin(along * GUST.along - t * GUST.alongSpeed);
  const b = Math.sin((along + shift) * GUST.along - (t + dt) * GUST.alongSpeed);
  assert.ok(Math.abs(a - b) < 1e-9);
});

test("windSwing / windAt agree and allocate nothing when given a sample", () => {
  const out = { dirX: 0, dirZ: 0, gust: 0, swing: 0 };
  const s = windAt(4, 5, 6, WIND, out);
  assert.equal(s, out);
  assert.equal(s.swing, windSwing(4, 5, 6));
  assert.equal(s.gust, windGust(4, 5, 6));
  assert.equal(s.dirX, WIND.dirX);
  const g = windGust(4, 5, 6);
  assert.ok(Math.abs(s.swing - (Math.sin(6 * 1.8 + 4 * 0.9 + 5 * 1.3) * (0.3 + 0.7 * g) + 0.55 * g)) < 1e-12);
});

test("windFrom normalises and keeps the rest", () => {
  const w = windFrom(0.8, 0.35);
  assert.ok(Math.abs(Math.hypot(w.dirX, w.dirY) - 1) < 1e-12);
  assert.equal(w.speed, WIND.speed);
  assert.deepEqual(windFrom(0, 0), WIND);
});

test("nightFactor: Starfall's dawn and dusk", () => {
  assert.equal(nightFactor(0), 1);
  assert.equal(nightFactor(0.5), 0);
  assert.equal(nightFactor(0.25), 0.5);
  assert.equal(nightFactor(0.75), 0.5);
  assert.equal(nightFactor(0.1), 1);
  assert.equal(nightFactor(0.9), 1);
  assert.equal(nightFactor(1.5), 0);
  assert.equal(nightFactor(-0.5), 0);
});
