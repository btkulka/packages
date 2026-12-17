/**
 * The ambience mix: how loud each ambient bed should be, from the land near a focus point (the camera's target) and
 * the time of day. Pure: no audio APIs; playback stays in the app (Starfall's sfx loops, Tome's sound engine).
 *
 * Ported from Starfall's src/v2/ambience.ts. Its six beds and their mapping are the default ({@link STARFALL_BEDS}):
 *
 *   forest_day / forest_night  the share of forest near the focus, by day (birds) and by night (crickets, owls)
 *   water                      the share of water near the focus (shore lapping)
 *   wind                       open (not forest / water) ground, more on ground higher than its surroundings
 *   village                    village influence at the focus (day only, faint)
 *   night                      night countryside, where it isn't forest
 *
 * The survey of the ground runs every half second over a radius of 8 tiles (every second tile); pulled far back,
 * the beds blend toward the general wind and night. An app renames or retunes beds by passing its own table.
 */

/** What an app tells the survey about one tile. Starfall's `AmbienceWorld`. */
export interface AmbienceWorld {
  /** The tile's land in the app's words, or undefined outside the world (not counted). */
  terrainAt(x: number, y: number): string | undefined;
  heightAt(x: number, y: number): number;
  /** Village influence 0 … 1 at the tile. */
  villageAt(x: number, y: number): number;
}

/** What counts as forest and water (everything else is open). Default: the names "forest" and "water". */
export type LandClass = "forest" | "water" | "open";
export type Classify = (terrain: string) => LandClass;
const starfallClass: Classify = (k) => (k === "forest" ? "forest" : k === "water" ? "water" : "open");

/** The land near a focus, each 0 … 1. */
export interface AmbienceLand {
  forest: number;
  water: number;
  open: number;
  /** How much higher the focus is than the ground round it (0 low … 1 a hilltop). */
  high: number;
  village: number;
}

export interface SurveyOptions {
  /** Survey radius and stride in tiles. Starfall 8 and 2. */
  radius?: number;
  stride?: number;
  classify?: Classify;
}

/**
 * Surveys the land round tile (fx, fy). Null when no tile there is in the world. Writes into `out` when given.
 */
export function surveyLand(world: AmbienceWorld, fx: number, fy: number, opts: SurveyOptions = {}, out?: AmbienceLand): AmbienceLand | null {
  const R = opts.radius ?? 8;
  const stride = opts.stride ?? 2;
  const classify = opts.classify ?? starfallClass;
  let forest = 0, water = 0, open = 0, n = 0, hSum = 0;
  for (let dy = -R; dy <= R; dy += stride) for (let dx = -R; dx <= R; dx += stride) {
    if (dx * dx + dy * dy > R * R) continue;
    const k = world.terrainAt(fx + dx, fy + dy);
    if (!k) continue;
    n++;
    const c = classify(k);
    if (c === "forest") forest++;
    else if (c === "water") water++;
    else open++;
    hSum += world.heightAt(fx + dx, fy + dy);
  }
  if (!n) return null;
  const h0 = world.heightAt(fx, fy);
  const land = out ?? { forest: 0, water: 0, open: 0, high: 0, village: 0 };
  land.forest = forest / n;
  land.water = water / n;
  land.open = open / n;
  // Higher than the ground around it → windier.
  land.high = Math.max(0, Math.min(1, (h0 - hSum / n) * 1.5 + 0.3));
  land.village = Math.max(0, Math.min(1, world.villageAt(fx, fy)));
  return land;
}

/** What a bed's weight is worked out from. */
export interface AmbienceContext {
  land: Readonly<AmbienceLand>;
  /** 0 day … 1 night, and 1 − night. */
  night: number;
  day: number;
  /** 0 close … 1 pulled far back (from the camera distance). */
  far: number;
  /** Starfall's forest presence: min(1, forest × 2.2), lessened when far. Shared by several beds. */
  forest: number;
}

/** One bed: its weight 0 … 1 before the ceiling, and the ceiling (keeps the mix balanced). */
export interface AmbienceBed {
  max: number;
  weight(c: AmbienceContext): number;
}

export type AmbienceBeds = Readonly<Record<string, AmbienceBed>>;

/** Starfall's six beds, by its ids (its sound files are amb_<id>). */
export const STARFALL_BEDS: AmbienceBeds = {
  forest_day: { max: 0.9, weight: (c) => c.forest * c.day },
  forest_night: { max: 0.9, weight: (c) => c.forest * c.night },
  water: { max: 0.85, weight: (c) => Math.min(1, c.land.water * 3) * (1 - c.far * 0.5) },
  wind: { max: 0.6, weight: (c) => Math.min(1, (c.land.open * 0.8 + c.land.high * 0.6) * (1 - c.forest * 0.6) + c.far * 0.4) },
  village: { max: 0.45, weight: (c) => c.land.village * c.day * (1 - c.far) },
  night: { max: 0.7, weight: (c) => c.night * (1 - c.forest * 0.7) },
};

export interface FarOptions {
  /** Camera distance where beds start blending toward wind and night, and over how far. Starfall 20 and 40. */
  farFrom?: number;
  farSpan?: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Each bed's gain (weight × ceiling) for the given land, night factor and camera distance, into `out` (keyed by bed
 * id). Starfall's mix exactly.
 */
export function ambienceTargets(
  land: Readonly<AmbienceLand>,
  night: number,
  camDist = 0,
  beds: AmbienceBeds = STARFALL_BEDS,
  opts: FarOptions = {},
  out: Record<string, number> = {},
): Record<string, number> {
  const day = 1 - night;
  const far = clamp01((camDist - (opts.farFrom ?? 20)) / (opts.farSpan ?? 40));
  const ctx: AmbienceContext = { land, night, day, far, forest: Math.min(1, land.forest * 2.2) * (1 - far * 0.5) };
  for (const id in beds) {
    const bed = beds[id]!;
    out[id] = bed.weight(ctx) * bed.max;
  }
  return out;
}

export interface AmbienceMixOptions extends SurveyOptions, FarOptions {
  /** The beds (ids, ceilings, weights). Default {@link STARFALL_BEDS}. */
  beds?: AmbienceBeds;
  /** Seconds between surveys of the ground. Starfall 0.5. */
  surveyEvery?: number;
  /**
   * Time constant (seconds) `levels` ease toward `targets` with. Starfall hands targets to Web Audio's
   * setTargetAtTime over 2.4 s / 3 = 0.8 s, so 0.8 matches what it plays. 0 jumps.
   */
  ease?: number;
}

export interface AmbienceMix {
  /** Each bed's gain right now, eased (feed straight to a volume). Keyed by bed id. */
  readonly levels: Readonly<Record<string, number>>;
  /** Each bed's gain to head for (feed to an audio ramp of your own: Starfall's `loop.set(gain, 2.4)`). */
  readonly targets: Readonly<Record<string, number>>;
  /** The last survey (zeros before the first, or while the focus is outside the world). */
  readonly land: Readonly<AmbienceLand>;
  /**
   * Once a frame (or as often as you like): dt seconds, the focus in tile coordinates (rounded to a tile for the
   * survey), the night factor, the camera's distance from the focus.
   */
  update(dt: number, fx: number, fy: number, night: number, camDist?: number): void;
}

/** A tiny ambience state: surveys the land round the focus every so often and eases each bed's gain. */
export function createAmbienceMix(world: AmbienceWorld, opts: AmbienceMixOptions = {}): AmbienceMix {
  const beds = opts.beds ?? STARFALL_BEDS;
  const every = opts.surveyEvery ?? 0.5;
  const ease = opts.ease ?? 0.8;
  const levels: Record<string, number> = {};
  const targets: Record<string, number> = {};
  for (const id in beds) levels[id] = targets[id] = 0;
  const land: AmbienceLand = { forest: 0, water: 0, open: 0, high: 0, village: 0 };
  const scratch: AmbienceLand = { ...land };
  let t = every; // survey on the first update

  return {
    levels,
    targets,
    land,
    update(dt, fx, fy, night, camDist = 0) {
      t += dt;
      if (t >= every) {
        t = 0;
        // Off the world: keep the last mix (as Starfall does).
        if (surveyLand(world, Math.round(fx), Math.round(fy), opts, scratch)) Object.assign(land, scratch);
      }
      ambienceTargets(land, night, camDist, beds, opts, targets);
      const k = ease > 0 ? 1 - Math.exp(-Math.max(0, dt) / ease) : 1;
      for (const id in beds) levels[id] = levels[id]! + (targets[id]! - levels[id]!) * k;
    },
  };
}
