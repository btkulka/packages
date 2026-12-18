// The apps' own copies, pasted verbatim (Dec 17 2026), are the reference: seeded worlds depend on every bit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRng, expRange, fnv1a, gauss, hash2, int, mulberry32, pick, pickWeighted, range, seedFrom, shuffle } from "./rng.js";
import { mulberry32 as fromFlow } from "./flow.js";
import { mulberry32 as fromCore } from "./index.js";

// starfall src/render/Stillfall.ts, Skybox.ts, src/ui/overlay/sceneAmbience.ts, tools/gen-tiles.mjs, gen-scatter.mjs
function starfallMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// starfall tools/ambient/synth.mjs makeRng (typed here)
function synthMakeRng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo: number, hi: number) => lo + (hi - lo) * next(),
    expRange: (lo: number, hi: number) => lo * Math.pow(hi / lo, next()),
    int: (lo: number, hi: number) => Math.floor(lo + (hi - lo + 1) * next()),
    pick: <T>(arr: T[]) => arr[Math.floor(next() * arr.length)],
    gauss: () => {
      let s = 0;
      for (let i = 0; i < 3; i++) s += next();
      return (s / 3 - 0.5) * 2;
    },
  };
}

// notion-tome-adventures src/features/maps/gen/prng.ts
function tomeMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function tomeHash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// starfall src/data/promptBuilder.ts and emotiveSymbols.ts
function starfallFnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// Seeds the apps use: small, 32-bit, negative, XOR-salted, past 2^32, and synth's float products.
const SEEDS = [0, 1, 7, 42, 99, 1337, 0x7fffffff, 0x80000000, 0xffffffff, -1, -123456, 2 ** 32 + 5, 12345 ^ 0xba771e, 3 * 2654435761 + 2 * 40503 + 7, 0x91f3, 0x7043];

test("mulberry32 matches Starfall's, synth's and Tome's copies bit for bit", () => {
  for (const seed of SEEDS) {
    const mine = mulberry32(seed), sf = starfallMulberry32(seed), syn = synthMakeRng(seed).next, tome = tomeMulberry32(seed);
    for (let i = 0; i < 2000; i++) {
      const v = mine();
      assert.equal(v, sf(), `starfall seed ${seed} #${i}`);
      assert.equal(v, syn(), `synth seed ${seed} #${i}`);
      assert.equal(v, tome(), `tome seed ${seed} #${i}`);
      assert.ok(v >= 0 && v < 1);
    }
  }
});

test("a known sequence stays put", () => {
  const r = mulberry32(42);
  assert.deepEqual([r(), r(), r()], [0.6011037519201636, 0.44829055899754167, 0.8524657934904099]);
});

test("mulberry32 is the same function from flow.ts and the core entry", () => {
  assert.equal(fromFlow, mulberry32);
  assert.equal(fromCore, mulberry32);
});

test("fnv1a matches Starfall's, and seedFrom joins parts with |", () => {
  for (const s of ["", "a", "villager-7|eyes", "héllo ☃ 𝄞", "x".repeat(500)]) assert.equal(fnv1a(s), starfallFnv1a(s));
  assert.equal(fnv1a(""), 0x811c9dc5);
  assert.equal(seedFrom("villager-7", "eyes"), starfallFnv1a("villager-7|eyes"));
  assert.equal(seedFrom(12, "x"), fnv1a("12|x"));
  assert.equal(seedFrom("solo"), fnv1a("solo"));
});

test("hash2 matches Tome's", () => {
  for (let x = -20; x < 20; x += 3) for (let y = -20; y < 20; y += 3) for (const s of SEEDS) assert.equal(hash2(x, y, s), tomeHash2(x, y, s));
});

test("range, int, expRange, gauss and pick match synth's makeRng draw for draw", () => {
  for (const seed of [1, 2, 99]) {
    const mine = createRng(seed), syn = synthMakeRng(seed);
    const list = ["a", "b", "c", "d", "e"];
    for (let i = 0; i < 300; i++) {
      assert.equal(mine.range(-3, 9), syn.range(-3, 9));
      assert.equal(mine.int(2, 6), syn.int(2, 6));
      assert.equal(mine.expRange(20, 8000), syn.expRange(20, 8000));
      assert.equal(mine.gauss(), syn.gauss());
      assert.equal(mine.pick(list), syn.pick(list));
    }
  }
});

test("the free helpers draw from the generator they're given, like the bound ones", () => {
  const a = mulberry32(5), b = createRng(5);
  assert.equal(range(a, 0, 10), b.range(0, 10));
  assert.equal(int(a, 1, 6), b.int(1, 6));
  assert.equal(expRange(a, 1, 100), b.expRange(1, 100));
  assert.equal(gauss(a), b.gauss());
  assert.equal(pick(a, [1, 2, 3]), b.pick([1, 2, 3]));
  assert.deepEqual(shuffle(a, [1, 2, 3, 4]), b.shuffle([1, 2, 3, 4]));
});

test("int covers both ends; pick a Tome-style list", () => {
  const r = mulberry32(3);
  const seen = new Set<number>();
  for (let i = 0; i < 500; i++) seen.add(int(r, 1, 4));
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4]);
  // Tome names.ts: list[Math.floor(rand() * list.length)]
  const t1 = mulberry32(8), t2 = mulberry32(8);
  const list = ["x", "y", "z"];
  for (let i = 0; i < 50; i++) assert.equal(pick(t1, list), list[Math.floor(t2() * list.length)]);
});

test("shuffle: a permutation, deterministic, leaves the input alone", () => {
  const input = Object.freeze([...Array(20).keys()]);
  const a = shuffle(mulberry32(11), input), b = shuffle(mulberry32(11), input);
  assert.deepEqual(a, b);
  assert.deepEqual([...a].sort((x, y) => x - y), [...input]);
  assert.notDeepEqual(a, [...input]);
  assert.deepEqual(shuffle(mulberry32(1), []), []);
});

test("pickWeighted follows the weights and skips zero", () => {
  const r = mulberry32(4);
  const counts = { a: 0, b: 0, c: 0 };
  for (let i = 0; i < 4000; i++) counts[pickWeighted(r, ["a", "b", "c"] as const, (k) => (k === "a" ? 3 : k === "b" ? 1 : 0))]++;
  assert.equal(counts.c, 0);
  assert.ok(counts.a > counts.b * 2.4 && counts.a < counts.b * 3.6, JSON.stringify(counts));
});

test("createRng takes a string seed through seedFrom", () => {
  assert.equal(createRng("region-12").next(), mulberry32(seedFrom("region-12"))());
});
