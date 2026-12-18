/**
 * Seeded randomness: the mulberry32 generator, FNV-1a string hashing, a per-tile hash, and the helpers built on
 * them (range, int, pick, shuffle, a seed from a string). Every value is bit-identical to the copies the apps had
 * (Starfall's Stillfall, Skybox, sceneAmbience, gen-tiles, gen-scatter and ambient/synth; Tome's maps/gen/prng.ts),
 * because seeded worlds depend on them. src/core/rng.test.ts holds those copies and checks.
 */

/** Seeded PRNG (mulberry32): the same seed gives the same sequence everywhere. Returns [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 32-bit FNV-1a of a string's UTF-16 code units, unsigned. Starfall's `fnv1a`. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A seed from strings and numbers: `fnv1a` of the parts joined with "|". One part is just `fnv1a(part)`. */
export function seedFrom(...parts: ReadonlyArray<string | number>): number {
  return fnv1a(parts.join("|"));
}

/** A stateless hash of a tile and a seed to [0, 1). Tome's `hash2`, for decoration derived per tile. */
export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** A fresh seed from Math.random, 0 … 2^31 − 2. Not seeded, by definition: for a new map's seed. */
export function randomSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}

/** A source of [0, 1): `mulberry32(seed)`, or anything shaped like it. */
export type Rand = () => number;

/** A float in [lo, hi): `lo + (hi − lo) · rand()`. */
export function range(rand: Rand, lo: number, hi: number): number {
  return lo + (hi - lo) * rand();
}

/** An integer in [lo, hi], both ends included. */
export function int(rand: Rand, lo: number, hi: number): number {
  return Math.floor(lo + (hi - lo + 1) * rand());
}

/** Log-uniform in [lo, hi): the right spread for frequencies and densities. Both ends > 0. */
export function expRange(rand: Rand, lo: number, hi: number): number {
  return lo * Math.pow(hi / lo, rand());
}

/** Roughly gaussian in [−1, 1]: the mean of three draws, centred and doubled. */
export function gauss(rand: Rand): number {
  let s = 0;
  for (let i = 0; i < 3; i++) s += rand();
  return (s / 3 - 0.5) * 2;
}

/** `true` with probability `p`. */
export function chance(rand: Rand, p: number): boolean {
  return rand() < p;
}

/** One element, uniformly: `list[floor(rand() · length)]`. Undefined for an empty list. One draw. */
export function pick<T>(rand: Rand, list: ArrayLike<T>): T {
  return list[Math.floor(rand() * list.length)]!;
}

/** One element, by weight (weights ≥ 0, not all 0). One draw. */
export function pickWeighted<T>(rand: Rand, list: ArrayLike<T>, weight: (item: T, i: number) => number): T {
  let total = 0;
  for (let i = 0; i < list.length; i++) total += Math.max(0, weight(list[i]!, i));
  let r = rand() * total;
  for (let i = 0; i < list.length; i++) {
    r -= Math.max(0, weight(list[i]!, i));
    if (r < 0) return list[i]!;
  }
  return list[list.length - 1]!;
}

/** A shuffled copy (Fisher–Yates from the end, one draw per element after the first). */
export function shuffle<T>(rand: Rand, list: ArrayLike<T>): T[] {
  const a = Array.from(list);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** A generator with the helpers bound to it. Starfall ambient/synth's `makeRng`, plus `shuffle` and `chance`. */
export interface Rng {
  /** [0, 1). */
  next: Rand;
  range(lo: number, hi: number): number;
  int(lo: number, hi: number): number;
  expRange(lo: number, hi: number): number;
  gauss(): number;
  chance(p: number): boolean;
  pick<T>(list: ArrayLike<T>): T;
  shuffle<T>(list: ArrayLike<T>): T[];
}

/** A seeded {@link Rng}. A string seed goes through {@link seedFrom}. */
export function createRng(seed: number | string): Rng {
  const next = mulberry32(typeof seed === "string" ? seedFrom(seed) : seed);
  return {
    next,
    range: (lo, hi) => range(next, lo, hi),
    int: (lo, hi) => int(next, lo, hi),
    expRange: (lo, hi) => expRange(next, lo, hi),
    gauss: () => gauss(next),
    chance: (p) => chance(next, p),
    pick: (list) => pick(next, list),
    shuffle: (list) => shuffle(next, list),
  };
}
