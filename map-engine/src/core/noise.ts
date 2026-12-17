/**
 * Seeded hashing and value noise: every placement in the engine draws its "randomness" from these, so the same
 * (x, y, seed) always gives the same answer on every client. Ported exactly from Starfall's `world/noise.ts` and
 * `world/worldSeed.ts` (its worlds depend on every bit), with the world seed passed in instead of read from state.
 */

/**
 * Deterministic integer hash of (x, y, seed) → [0, 1]. Uses true 32-bit multiplies (`Math.imul`) and unsigned shifts,
 * so it spreads over the whole range. Integer inputs only (fractions are truncated by the 32-bit maths).
 */
export function hash(x: number, y: number, seed = 1337): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 2654435761)) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * Smooth value noise in [0, 1): a hashed integer lattice `cell` tiles apart, sampled bilinearly with smoothstep
 * easing. Larger cells give lower-frequency fields. Continuous and deterministic.
 */
export function valueNoise(x: number, y: number, seed: number, cell: number): number {
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  const fx = x / cell - gx;
  const fy = y / cell - gy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(gx, gy, seed);
  const b = hash(gx + 1, gy, seed);
  const c = hash(gx, gy + 1, seed);
  const d = hash(gx + 1, gy + 1, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

/**
 * Folds a map's seed into a field's base salt, so every field moves together to a new map when the seed changes
 * while staying well apart from each other. When `seed` equals `identitySeed` the base comes back unchanged
 * (Starfall's DEFAULT_WORLD_SEED is 1: its original world predates seeds and must stay bit-for-bit the same). A
 * positive 31-bit int.
 */
export function seedShift(base: number, seed: number, identitySeed = 1): number {
  if (seed === identitySeed) return base;
  let h = (Math.imul(base, 374761393) + Math.imul(seed | 0, 2654435761)) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) & 0x7fffffff;
}

/** Hermite smoothstep of `v` between `e0` and `e1`: 0 below, 1 above, eased between. */
export function smoothstep(e0: number, e1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}
