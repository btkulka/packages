/**
 * Drifting motes (fireflies, snow, embers) on a layered value-noise flow field. Ported from Starfall's
 * src/render/Stillfall.ts (its maths; the Phaser layer stays there, and `fx`'s `createMotes` draws these in three.js)
 * and `valueNoise3` from src/world/noise.ts.
 *
 * A broad, slow octave gives the prevailing current; a finer, faster one (scaled by turbulence) gives the eddies that
 * make a mote hesitate and curl. Force is small and inertia large, so motes coast. One integer seed fixes the whole
 * weather: the field, birthplaces, phases and lifespans.
 *
 * Pure and allocation-free per step: the population lives in typed arrays, `step(dt)` writes them in place.
 *
 * Two modes:
 *   - "screen" is Starfall's 2D layer exactly (a w × h box in buffer pixels, drift on y, motes leaving the box or
 *     reaching the end of their life are reborn past the edge they drift in from). Same seed, same frames: same motes.
 *   - "world" (the default) is for a 3D map: the field lies on the ground plane (x, y = world x, z), drift moves
 *     height instead, and the box is centred on a focus the app moves (`setCenter`): motes wrap around it
 *     horizontally, so the population follows the camera, and are reborn at the far end when they fall or rise
 *     out of it. Units are field units throughout (`fx`'s renderer scales them to world units).
 */
import { hash } from "./noise.js";

/**
 * Smooth 3D value noise in [0, 1]: the `valueNoise` lattice with a third (z, time) axis, each integer z slice an
 * independent 2D field (the slice index folded into the seed), trilinear with smoothstep easing. Starfall's
 * `valueNoise3`, bit for bit, written without its per-call closure.
 */
export function valueNoise3(x: number, y: number, z: number, seed: number, cell: number): number {
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  const gz = Math.floor(z / cell);
  const fx = x / cell - gx;
  const fy = y / cell - gy;
  const fz = z / cell - gz;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  let s = (seed ^ Math.imul(gz, 0x9e3779b1)) >>> 0;
  let a = hash(gx, gy, s);
  let b = hash(gx + 1, gy, s);
  let c = hash(gx, gy + 1, s);
  let d = hash(gx + 1, gy + 1, s);
  const lo = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  s = (seed ^ Math.imul(gz + 1, 0x9e3779b1)) >>> 0;
  a = hash(gx, gy, s);
  b = hash(gx + 1, gy, s);
  c = hash(gx, gy + 1, s);
  d = hash(gx + 1, gy + 1, s);
  const hi = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  return lo + (hi - lo) * sz;
}

/** The flow field's two octaves. {@link FLOW} is Starfall's. */
export interface FlowOpts {
  /** Lattice spacing of both octaves, field units. */
  cell: number;
  /** Broad octave: position and time multipliers. */
  broadScale: number;
  broadTime: number;
  /** Fine octave: position multiplier (times turbulence), time multiplier, x and time offsets, seed offset. */
  fineScale: number;
  fineTime: number;
  fineOffsetX: number;
  fineOffsetT: number;
  fineSeed: number;
  /** How the octaves mix. */
  broadWeight: number;
  fineWeight: number;
  /** The mixed noise (0 … 1) times π times this is the angle: 4 lets the current turn round twice. */
  turns: number;
}

export const FLOW: Readonly<FlowOpts> = {
  cell: 24,
  broadScale: 0.6,
  broadTime: 1.6,
  fineScale: 2.4,
  fineTime: 4.8,
  fineOffsetX: 100,
  fineOffsetT: 50,
  fineSeed: 9173,
  broadWeight: 0.65,
  fineWeight: 0.35,
  turns: 4,
};

/** The wind angle (radians) at field point (x, y) and time t: Starfall's `fieldAngle`. */
export function flowAngle(x: number, y: number, t: number, turbulence: number, seed: number, flow: Readonly<FlowOpts> = FLOW): number {
  const broad = valueNoise3(x * flow.broadScale, y * flow.broadScale, t * flow.broadTime, seed, flow.cell);
  const fine = valueNoise3(
    x * flow.fineScale * turbulence + flow.fineOffsetX,
    y * flow.fineScale * turbulence,
    t * flow.fineTime + flow.fineOffsetT,
    seed + flow.fineSeed,
    flow.cell,
  );
  const n = broad * flow.broadWeight + fine * flow.fineWeight;
  return n * Math.PI * flow.turns;
}

/** Seeded PRNG (mulberry32): Starfall seeds its motes with it. Returns [0, 1). */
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

export type RGB = readonly [number, number, number];

/** A weather: how many motes, how they move and blink, and their palette (0 … 255). Starfall's `WeatherPreset`. */
export interface MotePreset {
  count: number;
  /** Strength of the flow field's push. */
  wind: number;
  /** Scales the fine octave's frequency. */
  turbulence: number;
  /** Steady bias: > 0 falls (snow), < 0 rises (embers, fireflies). */
  drift: number;
  /** How deep the blink is (0 steady … 1 off at the trough). */
  twinkle: number;
  /** Glow halo size relative to the mote. */
  glow: number;
  /** Velocity kept per step (inertia). */
  damping: number;
  /** Life and size ranges, seconds and field units. */
  life: readonly [number, number];
  size: readonly [number, number];
  palette: readonly RGB[];
  /** Emissive (drawn additive, fades in daylight) or not. */
  additive: boolean;
}

export type MoteKind = "fireflies" | "snow" | "embers";

/** Starfall's three weathers, unchanged. */
export const MOTE_PRESETS: Readonly<Record<MoteKind, Readonly<MotePreset>>> = {
  fireflies: {
    count: 110,
    wind: 0.4,
    turbulence: 1.1,
    drift: -0.15,
    twinkle: 0.35,
    glow: 1.6,
    damping: 0.93,
    life: [6, 12],
    size: [1.1, 2.4],
    palette: [
      [120, 90, 40],
      [200, 170, 70],
      [250, 220, 120],
      [255, 245, 200],
    ],
    additive: true,
  },
  snow: {
    count: 280,
    wind: 0.35,
    turbulence: 0.8,
    drift: 0.32,
    twinkle: 0.15,
    glow: 1.3,
    damping: 0.96,
    life: [7, 14],
    size: [1.0, 2.2],
    palette: [
      [150, 168, 198],
      [200, 214, 235],
      [235, 242, 252],
      [255, 255, 255],
    ],
    additive: false,
  },
  embers: {
    count: 90,
    wind: 0.6,
    turbulence: 1.6,
    drift: -0.35,
    twinkle: 0.55,
    glow: 1.8,
    damping: 0.91,
    life: [3, 7],
    size: [1.0, 2.3],
    palette: [
      [60, 20, 12],
      [180, 60, 20],
      [240, 120, 40],
      [255, 200, 120],
    ],
    additive: true,
  },
};

export interface MoteFieldOptions {
  /** A preset name or your own preset. Default fireflies. */
  preset?: MoteKind | MotePreset;
  /** Overrides the preset's count. */
  count?: number;
  /** One integer fixes the weather. Default 1 (Starfall's). */
  seed?: number;
  /** Default "world" (see the module comment). */
  mode?: "screen" | "world";
  /** Screen mode: the buffer's size (Starfall: the camera size over its pixel size). */
  width?: number;
  height?: number;
  /** Screen mode: how far past the box a mote may stray before it's reborn (30), and where it's reborn past the edge (10 + 0 … 40). */
  margin?: number;
  spawnPad?: readonly [number, number];
  /** World mode: half the box's width (field units) around the centre, and its height above the ground. */
  radius?: number;
  boxHeight?: number;
  /** World mode: drift's push on height (falling / rising speed) relative to Starfall's screen drift. Default 0.25. */
  fall?: number;
  /** World mode: how much the flow also bobs a mote up and down. Default 0.25. */
  bob?: number;
  /** World mode: how far a mote moves per step relative to Starfall's (slows the whole weather). Default 1. */
  speed?: number;
  /** Longest step simulated in one go, seconds (Starfall 0.05). */
  maxDt?: number;
  flow?: Readonly<FlowOpts>;
}

export interface MoteField {
  readonly count: number;
  readonly preset: Readonly<MotePreset>;
  readonly mode: "screen" | "world";
  /** Field position (screen: buffer pixels; world: ground x, y = world x, z) and height (world mode; 0 in screen). */
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly h: Float64Array;
  readonly vx: Float64Array;
  readonly vy: Float64Array;
  readonly vh: Float64Array;
  readonly size: Float64Array;
  readonly life: Float64Array;
  readonly maxLife: Float64Array;
  readonly phase: Float64Array;
  readonly twinkleRate: Float64Array;
  /** 0 … 1: where in the palette the mote's colour sits. */
  readonly colorT: Float64Array;
  /** Seconds simulated. */
  readonly time: number;
  /** World mode: the box's centre on the ground (field units). Motes wrap around it. */
  readonly cx: number;
  readonly cy: number;
  setCenter(cx: number, cy: number): void;
  /** Advance dt seconds (clamped to maxDt; dt ≤ 0 does nothing). */
  step(dt: number): void;
  /** Mote i's brightness 0 … ~1.05: fading in and out over its life, flaring with speed, blinking. Starfall's. */
  brightness(i: number): number;
  /** The palette entry mote i uses. */
  color(i: number): RGB;
}

const presetOf = (p: MoteFieldOptions["preset"]): Readonly<MotePreset> => (typeof p === "object" ? p : MOTE_PRESETS[p ?? "fireflies"]);

/** A seeded population of motes riding the flow field. */
export function createMoteField(opts: MoteFieldOptions = {}): MoteField {
  const cfg = presetOf(opts.preset);
  const N = Math.max(0, Math.floor(opts.count ?? cfg.count));
  const seed = opts.seed ?? 1;
  const world = (opts.mode ?? "world") === "world";
  const W = opts.width ?? 320;
  const H = opts.height ?? 180;
  const margin = opts.margin ?? 30;
  const [pad0, pad1] = opts.spawnPad ?? [10, 40];
  const R = opts.radius ?? 300;
  const BH = opts.boxHeight ?? 150;
  const fall = opts.fall ?? 0.25;
  const bob = opts.bob ?? 0.25;
  const speed = opts.speed ?? 1;
  const maxDt = opts.maxDt ?? 0.05;
  const flow = opts.flow ?? FLOW;
  const rng = mulberry32(seed);

  const x = new Float64Array(N), y = new Float64Array(N), h = new Float64Array(N);
  const vx = new Float64Array(N), vy = new Float64Array(N), vh = new Float64Array(N);
  const size = new Float64Array(N), life = new Float64Array(N), maxLife = new Float64Array(N);
  const phase = new Float64Array(N), twinkleRate = new Float64Array(N), colorT = new Float64Array(N);
  let time = 0;
  let cx = 0, cy = 0;

  // Starfall's Mote.reset, draw for draw. World mode draws height last (an extra draw, after Starfall's).
  const reset = (i: number, anywhere: boolean, worldH: number) => {
    if (world) {
      x[i] = cx - R + rng() * 2 * R;
      y[i] = cy - R + rng() * 2 * R;
    } else {
      x[i] = rng() * W;
      y[i] = anywhere ? rng() * H : cfg.drift >= 0 ? -pad0 - rng() * pad1 : H + pad0 + rng() * pad1;
    }
    vx[i] = 0;
    vy[i] = 0;
    vh[i] = 0;
    size[i] = cfg.size[0] + rng() * (cfg.size[1] - cfg.size[0]);
    maxLife[i] = cfg.life[0] + rng() * (cfg.life[1] - cfg.life[0]);
    life[i] = anywhere ? rng() * maxLife[i]! : 0;
    phase[i] = rng() * Math.PI * 2;
    twinkleRate[i] = 1.2 + rng() * 1.8;
    colorT[i] = rng();
    h[i] = world ? (worldH < 0 ? rng() * BH : worldH) : 0;
  };
  for (let i = 0; i < N; i++) reset(i, true, -1);

  const wrap = (v: number, c: number) => {
    const lo = c - R;
    if (v >= lo && v <= c + R) return v;
    const span = 2 * R;
    return lo + ((((v - lo) % span) + span) % span);
  };

  const field: MoteField = {
    count: N,
    preset: cfg,
    mode: world ? "world" : "screen",
    x, y, h, vx, vy, vh, size, life, maxLife, phase, twinkleRate, colorT,
    get time() {
      return time;
    },
    get cx() {
      return cx;
    },
    get cy() {
      return cy;
    },
    setCenter(nx, ny) {
      cx = nx;
      cy = ny;
    },
    step(dtIn) {
      if (!(dtIn > 0)) return;
      const dt = Math.min(maxDt, dtIn);
      time += dt;
      for (let i = 0; i < N; i++) {
        const ang = flowAngle(x[i]!, y[i]!, time, cfg.turbulence, seed, flow);
        const fx = Math.cos(ang) * cfg.wind;
        if (world) {
          const fy = Math.sin(ang) * cfg.wind * 0.6;
          const fh = -cfg.drift * fall + Math.cos(ang * 1.7) * cfg.wind * bob;
          vx[i] = (vx[i]! + fx * dt * 60) * cfg.damping;
          vy[i] = (vy[i]! + fy * dt * 60) * cfg.damping;
          vh[i] = (vh[i]! + fh * dt * 60) * cfg.damping;
          x[i] = wrap(x[i]! + vx[i]! * dt * 30 * speed, cx);
          y[i] = wrap(y[i]! + vy[i]! * dt * 30 * speed, cy);
          h[i] = h[i]! + vh[i]! * dt * 30 * speed;
          phase[i] = phase[i]! + twinkleRate[i]! * dt;
          life[i] = life[i]! + dt;
          if (h[i]! < 0) reset(i, false, BH);
          else if (h[i]! > BH) reset(i, false, 0);
          else if (life[i]! >= maxLife[i]!) reset(i, false, -1);
        } else {
          const fy = Math.sin(ang) * cfg.wind * 0.6 + cfg.drift;
          vx[i] = (vx[i]! + fx * dt * 60) * cfg.damping;
          vy[i] = (vy[i]! + fy * dt * 60) * cfg.damping;
          x[i] = x[i]! + vx[i]! * dt * 30;
          y[i] = y[i]! + vy[i]! * dt * 30;
          phase[i] = phase[i]! + twinkleRate[i]! * dt;
          life[i] = life[i]! + dt;
          const px = x[i]!, py = y[i]!;
          if (px < -margin || px > W + margin || py < -margin || py > H + margin || life[i]! >= maxLife[i]!) reset(i, false, 0);
        }
      }
    },
    brightness(i) {
      const lifeFrac = life[i]! / maxLife[i]!;
      const fade = Math.min(1, lifeFrac * 6) * Math.min(1, (1 - lifeFrac) * 4);
      const sp = Math.min(1, Math.hypot(vx[i]!, vy[i]!) / 3);
      const flare = 0.75 + sp * 0.3;
      const tw = 1 - cfg.twinkle * (0.5 + 0.5 * Math.sin(phase[i]!));
      return Math.max(0, fade * flare * tw);
    },
    color(i) {
      const pal = cfg.palette;
      return pal[Math.round(colorT[i]! * (pal.length - 1))]!;
    },
  };
  return field;
}
