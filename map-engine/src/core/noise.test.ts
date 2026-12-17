import { test } from "node:test";
import assert from "node:assert/strict";
import { hash, seedShift, smoothstep, valueNoise } from "./index.js";

// Reference values from Starfall's own world/noise.ts and world/worldSeed.ts (run under its tsx, Dec 16 2026).

test("hash matches Starfall's bit for bit", () => {
  const cases: Array<[number, number, number, number]> = [
    [0, 0, 1337, 0.07625634038733699],
    [5, -3, 9100, 0.09282527470328503],
    [-40, 40, 2654435761, 0.9629803260236467],
    [123456, -7, 0, 0.7160886497507079],
    [17, 99, 52, 0.6059510990991144],
  ];
  for (const [x, y, s, want] of cases) assert.equal(hash(x, y, s), want);
  assert.equal(hash(0, 0), hash(0, 0, 1337));
});

test("valueNoise matches Starfall's and stays in [0, 1)", () => {
  assert.equal(valueNoise(0.5, 0.25, 9152, 11), 0.25186172668773893);
  assert.equal(valueNoise(-13, 27, 77, 11), 0.14166113742678466);
  assert.equal(valueNoise(3.7, -8.2, 5, 4), 0.9118796043212268);
  for (let i = 0; i < 200; i++) {
    const v = valueNoise(i * 0.37 - 30, i * 0.91 - 50, 9, 6);
    assert.ok(v >= 0 && v < 1);
  }
});

test("seedShift matches Starfall's world seeds, identity on its default seed", () => {
  assert.equal(seedShift(9100, 1), 9100);
  assert.deepEqual([seedShift(9100, 711022), seedShift(9300, 711022)], [2092792878, 965922337]);
  assert.deepEqual([seedShift(9100, 4242), seedShift(9300, 4242)], [641172587, 1115860687]);
  assert.notEqual(seedShift(9100, 1, 0), 9100);
});

test("smoothstep eases from 0 to 1", () => {
  assert.equal(smoothstep(1, 3, 0), 0);
  assert.equal(smoothstep(1, 3, 2), 0.5);
  assert.equal(smoothstep(1, 3, 9), 1);
});
