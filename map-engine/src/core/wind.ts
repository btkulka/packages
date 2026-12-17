/**
 * The wind: one direction for the whole map, gusts travelling across it, and the sway they give anything rooted.
 * Pure maths, shared by the CPU (smoke drift, anything an app moves by hand) and the GPU (`fx`'s sway patch is
 * written from the same constants, {@link GUST}), so what sways and what drifts agree.
 *
 * Ported from Starfall: `windPhase` / `WIND` from src/world/wind.ts (the 2D game's coherent forest ripple), the
 * gust field and swing from the sway shader in src/v2/fx.ts.
 *
 * Coordinates: the wind's (dirX, dirY) is a direction on the map's ground plane. Starfall's tile (x, y) is world
 * (x, z), so in three.js the wind blows along (dirX, 0, dirY).
 */

export interface WindOpts {
  dirX: number;
  dirY: number;
  /** Phase cycles added per tile along the wind axis (wavelength). */
  spatial: number;
  /** Sway loops per second the gust advances. */
  speed: number;
  /** Per-tree phase desync amplitude (fraction of a full loop). */
  jitter: number;
}

/** Starfall's shipped wind (direction normalize(1, 0.35)). */
export const WIND: WindOpts = (() => {
  const len = Math.hypot(1, 0.35);
  return { dirX: 1 / len, dirY: 0.35 / len, spatial: 0.16, speed: 0.22, jitter: 0.18 };
})();

/** A wind blowing along (dx, dy) (normalised; a zero vector keeps `base`'s direction), the rest from `base`. */
export function windFrom(dx: number, dy: number, base: WindOpts = WIND): WindOpts {
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return { ...base };
  return { ...base, dirX: dx / len, dirY: dy / len };
}

/**
 * The sway-loop position in [0,1) for a tree at (tx, ty), given the real-seconds wind clock and the tree's jitter
 * roll (a 0..1 hash of its tile). Starfall's 2D ripple, unchanged.
 */
export function windPhase(tx: number, ty: number, clockSec: number, jitterRoll: number, opts: WindOpts = WIND): number {
  const along = opts.dirX * tx + opts.dirY * ty;
  const phase = along * opts.spatial + clockSec * opts.speed + jitterRoll * opts.jitter;
  return phase - Math.floor(phase);
}

/**
 * The gust field's constants, shared with the sway shader: bands crossing the map along the wind (`along` cycles a
 * unit, moving at `alongSpeed`), broken up across it; then each rooted thing swings at `swingRate` with a spatial
 * phase, and `lean` of the gust holds it downwind.
 */
export const GUST = {
  along: 0.33,
  alongSpeed: 0.85,
  across: 0.21,
  acrossSpeed: 0.27,
  acrossPhase: 1.7,
  swingRate: 1.8,
  swingX: 0.9,
  swingZ: 1.3,
  lean: 0.55,
  /** How much the swing keeps when the gust is calm (0.3 + 0.7 · gust). */
  calm: 0.3,
} as const;

/** How strong the gust is at ground point (x, z) at time t seconds: 0 (calm) … 1 (full gust). */
export function windGust(x: number, z: number, t: number, wind: Pick<WindOpts, "dirX" | "dirY"> = WIND): number {
  const along = x * wind.dirX + z * wind.dirY;
  const across = x * -wind.dirY + z * wind.dirX;
  return 0.5 + 0.5 * Math.sin(along * GUST.along - t * GUST.alongSpeed) * Math.sin(across * GUST.across + t * GUST.acrossSpeed + GUST.acrossPhase);
}

/**
 * How far something rooted at (x, z) leans downwind at time t, before its own strength: the swing back and forth
 * (wider in a gust) plus the gust's steady lean. Roughly −0.3 … 1.55. The sway shader moves a vertex by
 * strength · band weight · (swing + flutter) along the wind.
 */
export function windSwing(x: number, z: number, t: number, wind: Pick<WindOpts, "dirX" | "dirY"> = WIND): number {
  const g = windGust(x, z, t, wind);
  return Math.sin(t * GUST.swingRate + x * GUST.swingX + z * GUST.swingZ) * (GUST.calm + (1 - GUST.calm) * g) + GUST.lean * g;
}

export interface WindSample {
  /** The wind's direction on the ground (world x, z). */
  dirX: number;
  dirZ: number;
  /** {@link windGust}. */
  gust: number;
  /** {@link windSwing}. */
  swing: number;
}

/** The wind at (x, z, t) in one go, written into `out` (no allocation when you pass one). */
export function windAt(x: number, z: number, t: number, wind: Pick<WindOpts, "dirX" | "dirY"> = WIND, out: WindSample = { dirX: 0, dirZ: 0, gust: 0, swing: 0 }): WindSample {
  out.dirX = wind.dirX;
  out.dirZ = wind.dirY;
  out.gust = windGust(x, z, t, wind);
  out.swing = windSwing(x, z, t, wind);
  return out;
}

/** Day phase where night has fully ended / begins (0 midnight, 0.5 noon): Starfall's dawn and dusk. */
export const DAWN: readonly [number, number] = [0.2, 0.3];
export const DUSK: readonly [number, number] = [0.7, 0.8];

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * 0 in full day, 1 in full night, eased through dusk and dawn, for a day phase t (0 midnight, 0.5 noon; wraps).
 * Starfall's src/v2/atmosphere.ts. The fx light rig and smoke take a night factor like this; an app with its own
 * sky (Tome) passes its own.
 */
export function nightFactor(t: number, dawn: readonly [number, number] = DAWN, dusk: readonly [number, number] = DUSK): number {
  const p = ((t % 1) + 1) % 1;
  if (p < 0.5) return 1 - smooth(dawn[0], dawn[1], p);
  return smooth(dusk[0], dusk[1], p);
}
