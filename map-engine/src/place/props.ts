/**
 * Prop placement (ported from Starfall's v2/propPlacement.ts): pure and seeded, so the same view always dresses
 * the same map. The app passes its prop kinds and the rules for where each grows; the engine runs the phases:
 *
 *  0. VILLAGE: the dressing round buildings (village.ts) goes first; nature gives way where village influence is
 *     strong (`thinAbove`). `afterVillage` lets the app place its own pieces next (Starfall: stumps round its
 *     lumber camp) through the same `Placer`.
 *  1. GARDENS: flower beds on the village's soft edge, spaced, so they read as someone's planting.
 *  2. CRATERS: a rare landmark on open flat ground with a cleared ring and debris thrown round it.
 *  3. FINDS: rare things at most one per cell, far from the hub, villages and each other, capped per map.
 *  4. CLUSTERS: one candidate centre per cell, gated by low-frequency noise so dressing comes in patches, eased in
 *     away from the hub and thinned by villages; the tile's context (first matching rule) picks a mix, never the
 *     same as the cluster to the left or above; members spiral out with a hero / mid / small size hierarchy.
 *
 * Every prop keeps its personal space (Poisson disc), off tree trunks, off a tile's lip where the ground drops,
 * out of crater rings, at most `tileCap` a tile. Kinds may face water (reeds), lie along a wood's edge (logs),
 * lean (boulders) and sink into the ground (rocks).
 */
import { chebyshev, tileKey, type Step } from "../core/grid.js";
import { hash, seedShift, smoothstep, valueNoise } from "../core/noise.js";
import { contextReader, N4, N8, openSide } from "./ecology.js";
import { villageDressing, villageField, type Footprint, type VillageField, type VillageOptions } from "./village.js";
import type { PlaceTile, PlaceView, PropInstance, PropKindDef, PropKinds, Rule, TileContext } from "./types.js";

/** A cluster mix: the first kind is the hero; members cycle through the list. */
export interface Mix {
  kinds: string[];
  /** Member counts to pick from (hashed). */
  counts: number[];
  /** How far members spread from the centre, in tiles. */
  spread: number;
}

export interface ClusterOptions {
  /** One candidate centre per cell × cell tiles (default 4). */
  cell?: number;
  /** Lattice spacing of the regional gate's noise (default 11). */
  regionCell?: number;
  /** A tile's context: the first whose rule holds (ids may repeat, for one context reached by several rules). */
  contexts: Array<{ id: string; when: Rule }>;
  /** Per context id: how likely a centre becomes a cluster, and the mixes to choose from. */
  dressing: Record<string, { chance: number; mixes: Mix[] }>;
  /** Size ranks inside a cluster: hero, mids, smalls (default [1, 0.72, 0.72, 0.5, 0.5]). */
  hierarchy?: number[];
}

export interface GardenOptions {
  /** Village influence band the beds sit in (default [0.2, 0.5]: past the yards and lanes, before the wild). */
  band?: readonly [number, number];
  /** Beds at least this far apart, Chebyshev (default 3). */
  spacing?: number;
  /** Chance a tile starts a bed (default 0.3). */
  chance?: number;
  /** Ground a bed wants (beyond not blocked). */
  where?: Rule;
  /** Bed compositions, first kind in the middle: the first whose `below` beats the bed's hash (none = always). */
  beds: Array<{ kinds: string[]; below?: number }>;
}

export interface CraterOptions {
  /** The landmark and the debris thrown round it. */
  kind: string;
  debris: string;
  /** At most one per cell × cell tiles (default 15)… */
  cell?: number;
  /** …never this near the hub (default 12) or another (default 13). */
  minHub?: number;
  spacing?: number;
  /** Empty ground kept round it apart from its own debris (default 2.9). */
  clear?: number;
  /** Where it may fall (beyond not blocked, and level ground with no water or blocked tile round it). */
  where?: Rule;
  /** Chance a cell looks for a spot (default 0.85; most looks find none), tries per cell (default 24), debris pieces (default 4). */
  chance?: number;
  tries?: number;
  pieces?: number;
}

export interface FindOptions {
  /** One try per cell × cell tiles (default 11)… */
  cell?: number;
  /** …never this near the hub (default 11), another find or a crater (default 9), nor in a village. */
  minHub?: number;
  spacing?: number;
  /** At most this many of each find per map (default 4). */
  max?: number;
  /** Chance a cell gets one (default 0.6), tries per cell (default 16). */
  chance?: number;
  tries?: number;
  /** What can be found, picked per cell by hash (a disabled kind leaves its cells empty). */
  list: Array<{ kind: string; where: Rule; tilt?: number; beside?: string[] }>;
}

export interface PlaceOptions {
  /** Base salt for every hash, shifted by the view's seed (default Starfall's 9100). */
  salt?: number;
  /** The seed `seedShift` leaves alone (default 1, Starfall's original world). */
  identitySeed?: number;
  /** Woodland and rock ground (defaults: ground "forest", "stone"). */
  wood?: (t: PlaceTile) => boolean;
  rock?: (t: PlaceTile) => boolean;
  /** Tiles nothing grows or stands on, as "x,y" keys: footprints, yards, lanes. */
  reserved?: Iterable<string>;
  /**
   * The map's focal point (Starfall's idol): empty within `clear` (Chebyshev), density easing back in over
   * `fadeIn` (Euclidean), and craters and finds keep their `minHub` from it.
   */
  hub?: Step & { clear?: number; fadeIn?: readonly [number, number] };
  /** Trees whose trunks props keep clear of: the trunk on a tile (null where none), and the keep-out (default 0.34). */
  trunks?: { at(x: number, y: number): Step | null; clear?: number };
  /** Buildings: the village field thins nature round them; with `roles`, they get dressed too. */
  village?: { footprints: Footprint[] } & Partial<VillageOptions>;
  /** Nature and landmarks give way where village influence exceeds this (default 0.5). */
  thinAbove?: number;
  /** At most this many props on one tile (default 3). */
  tileCap?: number;
  /** The app's own phase, run after the village dressing. */
  afterVillage?: (p: Placer) => void;
  gardens?: GardenOptions;
  craters?: CraterOptions;
  finds?: FindOptions;
  clusters?: ClusterOptions;
}

/** The placement state, for an app's own phase (`afterVillage`). */
export interface Placer {
  kinds: PropKinds;
  /** The shifted salt: hash(x, y, salt + n) for the app's own draws. */
  salt: number;
  /** Placed so far, in order. */
  props: readonly PropInstance[];
  field: VillageField;
  ctx(x: number, y: number): TileContext;
  inside(x: number, y: number): boolean;
  isReserved(x: number, y: number): boolean;
  /** May `kind` stand at (x, y) at this scale: its rule, the village, the tile cap, lips, trunks, craters, spacing. */
  fits(kind: string, x: number, y: number, scale: number): boolean;
  /** Clear of the trunks on this and neighbouring tiles, for a prop of radius r. */
  offTrunks(x: number, y: number, r: number): boolean;
  /** Placed props whose centre lies in tile cell (floor x, floor y). */
  placedIn(gx: number, gy: number): readonly PropInstance[];
  put(p: PropInstance): void;
  /** Keep the ground within the crater clearance of (x, y) free of later props. */
  keepOut(x: number, y: number): void;
}

const def = (kinds: PropKinds, kind: string): PropKindDef => {
  const d = kinds[kind];
  if (!d) throw new Error(`place: unknown prop kind "${kind}"`);
  return d;
};
const enabled = (d: PropKindDef) => d.enabled !== false;

/** Every prop in `view.bounds`, deterministic for the view's seed. */
export function placeProps(view: PlaceView, kinds: PropKinds, opts: PlaceOptions = {}): PropInstance[] {
  return createPlacer(view, kinds, opts).run();
}

/** The placement engine with its phases exposed (what `placeProps` runs). */
export function createPlacer(view: PlaceView, kinds: PropKinds, opts: PlaceOptions = {}): Placer & { run(): PropInstance[] } {
  const S = seedShift(opts.salt ?? 9100, view.seed, opts.identitySeed ?? 1);
  const { x0, y0, x1, y1 } = view.bounds;
  const reserved = new Set(opts.reserved ?? []);
  const hub = opts.hub;
  const hubD = (x: number, y: number) => (hub ? Math.hypot(x - hub.x, y - hub.y) : Infinity);
  const hubClear = hub?.clear;
  const ctx = contextReader(view, {
    wood: opts.wood,
    rock: opts.rock,
    reserved,
    clear: hub && hubClear !== undefined ? (x, y) => chebyshev(x, y, hub.x, hub.y) <= hubClear : undefined,
  });
  const fps = opts.village?.footprints ?? [];
  const village = opts.village?.roles
    ? villageDressing(view, fps, kinds, { ...opts.village, roles: opts.village.roles, hub: opts.village.hub ?? hub })
    : { props: [] as PropInstance[], field: villageField(fps, opts.village?.radius) };
  const field = village.field;
  const thinAbove = opts.thinAbove ?? 0.5;
  const tileCap = opts.tileCap ?? 3;
  const trunkAt = opts.trunks?.at;
  const trunkClear = opts.trunks?.clear ?? 0.34;
  const craterClear = opts.craters?.clear ?? 2.9;

  const out: PropInstance[] = [];
  const perTile = new Map<string, number>();
  const grid = new Map<string, PropInstance[]>();
  const inside = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const keepOuts: Array<{ x: number; y: number }> = [];
  const NONE: PropInstance[] = [];
  const placedIn = (gx: number, gy: number) => grid.get(tileKey(gx, gy)) ?? NONE;

  const offTrunks = (x: number, y: number, r: number) => {
    if (!trunkAt) return true;
    const tx = Math.round(x), ty = Math.round(y);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const tr = trunkAt(tx + ox, ty + oy);
      if (tr && Math.hypot(tr.x - x, tr.y - y) < trunkClear + r * 0.4) return false;
    }
    return true;
  };

  const fits = (kind: string, x: number, y: number, scale: number): boolean => {
    const d = def(kinds, kind);
    const tx = Math.round(x), ty = Math.round(y);
    if (!inside(tx, ty)) return false;
    const c = ctx(tx, ty);
    if (c.blocked || (d.where && !d.where(c, ctx))) return false;
    if ((d.category ?? "nature") !== "village" && field.influence(tx, ty) > thinAbove) return false;
    if ((perTile.get(tileKey(tx, ty)) ?? 0) >= tileCap) return false;
    const r = d.radius * scale;
    // Keep off the tile's lip where it drops (bevels sink there): stay near the middle on edge tiles.
    const edgy = Math.abs(x - tx) > 0.34 || Math.abs(y - ty) > 0.34;
    if (edgy && !d.bank) {
      for (const [dx, dy] of N4) {
        const n = ctx(tx + dx, ty + dy).tile;
        if ((n.level < c.tile.level || n.water) && (x - tx) * dx + (y - ty) * dy > 0.3) return false;
      }
    }
    if (!offTrunks(x, y, r)) return false;
    for (const f of keepOuts) if (Math.hypot(f.x - x, f.y - y) < craterClear) return false;
    for (let gy = Math.floor(y) - 2; gy <= Math.floor(y) + 2; gy++) for (let gx = Math.floor(x) - 2; gx <= Math.floor(x) + 2; gx++) {
      for (const p of placedIn(gx, gy)) {
        if (Math.hypot(p.x - x, p.y - y) < r + def(kinds, p.kind).radius * p.scale) return false;
      }
    }
    return true;
  };

  const put = (p: PropInstance) => {
    out.push(p);
    const k = tileKey(Math.floor(p.x), Math.floor(p.y));
    const list = grid.get(k);
    if (list) list.push(p);
    else grid.set(k, [p]);
    const tk = tileKey(p.tx, p.ty);
    perTile.set(tk, (perTile.get(tk) ?? 0) + 1);
  };

  const placer: Placer = {
    kinds,
    salt: S,
    props: out,
    field,
    ctx,
    inside,
    isReserved: (x, y) => reserved.has(tileKey(x, y)),
    fits,
    offTrunks,
    placedIn,
    put,
    keepOut: (x, y) => { keepOuts.push({ x, y }); },
  };

  const gardens = (g: GardenOptions) => {
    const band = g.band ?? [0.2, 0.5];
    const spacing = g.spacing ?? 3;
    const chance = g.chance ?? 0.3;
    const beds: Array<{ x: number; y: number }> = [];
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const tx = cx, ty = cy;
      if (hash(cx, cy, S + 200) > chance) continue;
      if (beds.some((b) => Math.max(Math.abs(b.x - tx), Math.abs(b.y - ty)) < spacing)) continue;
      const inf = field.influence(tx, ty);
      if (inf < band[0] || inf > band[1]) continue;
      const c = ctx(tx, ty);
      if (c.blocked || (g.where && !g.where(c, ctx))) continue;
      const h = hash(cx, cy, S + 203);
      const bed = g.beds.find((b) => b.below === undefined || h < b.below)?.kinds;
      if (!bed) continue;
      const ox = tx + (hash(cx, cy, S + 204) - 0.5) * 0.4, oy = ty + (hash(cx, cy, S + 205) - 0.5) * 0.4;
      beds.push({ x: tx, y: ty });
      bed.forEach((kind, i) => {
        const a = hash(cx, cy, S + 206) * Math.PI * 2 + i * 2.1;
        const d = i === 0 ? 0 : 0.42 + hash(cx + i, cy, S + 207) * 0.15;
        const x = ox + Math.cos(a) * d, y = oy + Math.sin(a) * d;
        const scale = def(kinds, kind).size * (i === 0 ? 1 : 0.8) * (0.9 + hash(cx + i, cy, S + 208) * 0.2);
        if (fits(kind, x, y, scale)) put({ kind, x, y, tx: Math.round(x), ty: Math.round(y), yaw: hash(cx + i, cy, S + 209) * Math.PI * 2, scale, tilt: 0, sink: 0.02 });
      });
    }
  };

  const craters = (o: CraterOptions) => {
    const cell = o.cell ?? 15, minHub = o.minHub ?? 12, spacing = o.spacing ?? 13, tries = o.tries ?? 24;
    const chance = o.chance ?? 0.85;
    const pieces = o.pieces ?? 4;
    const placed: Array<{ x: number; y: number }> = [];
    for (let cy = Math.floor(y0 / cell); cy <= Math.ceil(y1 / cell); cy++) for (let cx = Math.floor(x0 / cell); cx <= Math.ceil(x1 / cell); cx++) {
      if (hash(cx, cy, S + 1) > chance) continue;
      let tx = 0, ty = 0, found = false;
      for (let k = 0; k < tries && !found; k++) {
        tx = Math.round((cx + 0.15 + hash(cx * 97 + k, cy, S + 2) * 0.7) * cell);
        ty = Math.round((cy + 0.15 + hash(cx, cy * 97 + k, S + 3) * 0.7) * cell);
        if (!inside(tx, ty) || hubD(tx, ty) < minHub) continue;
        if (placed.some((f) => Math.hypot(f.x - tx, f.y - ty) < spacing)) continue;
        const c = ctx(tx, ty);
        if (c.blocked || (o.where && !o.where(c, ctx))) continue;
        let level = true;
        for (const [dx, dy] of N8) {
          const n = ctx(tx + dx, ty + dy);
          if (n.tile.level !== c.tile.level || n.tile.water || n.blocked) level = false;
        }
        found = level;
      }
      if (!found) continue;
      const fx = tx + (hash(tx, ty, S + 4) - 0.5) * 0.3;
      const fy = ty + (hash(tx, ty, S + 5) - 0.5) * 0.3;
      put({ kind: o.kind, x: fx, y: fy, tx, ty, yaw: hash(tx, ty, S + 6) * Math.PI * 2, scale: def(kinds, o.kind).size, tilt: 0.12, sink: 0.12 });
      for (let i = 0; i < pieces; i++) {
        const a = (i / pieces) * Math.PI * 2 + hash(tx, ty, S + 10 + i) * 1.2;
        const d = 1.7 + hash(tx, ty, S + 20 + i) * 0.7;
        const sx = fx + Math.cos(a) * d, sy = fy + Math.sin(a) * d;
        const sc = 0.5 + hash(tx, ty, S + 30 + i) * 0.22;
        if (fits(o.debris, sx, sy, sc)) {
          put({ kind: o.debris, x: sx, y: sy, tx: Math.round(sx), ty: Math.round(sy), yaw: hash(tx, ty, S + 40 + i) * Math.PI * 2, scale: sc, tilt: 0.2, sink: 0.06 });
        }
      }
      placed.push({ x: fx, y: fy });
      keepOuts.push({ x: fx, y: fy });
    }
  };

  const finds = (o: FindOptions) => {
    const cell = o.cell ?? 11, minHub = o.minHub ?? 11, spacing = o.spacing ?? 9, max = o.max ?? 4, tries = o.tries ?? 16;
    const chance = o.chance ?? 0.6;
    for (let cy = Math.floor(y0 / cell); cy <= Math.ceil(y1 / cell); cy++) for (let cx = Math.floor(x0 / cell); cx <= Math.ceil(x1 / cell); cx++) {
      const find = o.list[Math.floor(hash(cx, cy, S + 90) * o.list.length)]!;
      const fd = def(kinds, find.kind);
      if (!enabled(fd) || hash(cx, cy, S + 91) > chance) continue;
      if (out.filter((p) => p.kind === find.kind).length >= max) continue;
      for (let k = 0; k < tries; k++) {
        const tx = Math.round((cx + 0.1 + hash(cx * 89 + k, cy, S + 92) * 0.8) * cell);
        const ty = Math.round((cy + 0.1 + hash(cx, cy * 89 + k, S + 93) * 0.8) * cell);
        if (!inside(tx, ty) || hubD(tx, ty) < minHub || field.influence(tx, ty) > 0) continue;
        if (keepOuts.some((f) => Math.hypot(f.x - tx, f.y - ty) < spacing)) continue;
        const c = ctx(tx, ty);
        if (c.blocked || !find.where(c, ctx)) continue;
        const x = tx + (hash(tx, ty, S + 94) - 0.5) * 0.3, y = ty + (hash(tx, ty, S + 95) - 0.5) * 0.3;
        const scale = fd.size * (0.92 + hash(tx, ty, S + 96) * 0.16);
        if (!fits(find.kind, x, y, scale)) continue;
        put({ kind: find.kind, x, y, tx, ty, yaw: hash(tx, ty, S + 97) * Math.PI * 2, scale, tilt: find.tilt ?? 0, sink: 0.04 });
        (find.beside ?? []).forEach((kind, i) => {
          const bd = def(kinds, kind);
          if (!enabled(bd)) return;
          const a = hash(tx, ty, S + 98 + i) * Math.PI * 2;
          const bx = x + Math.cos(a) * 1.3, by = y + Math.sin(a) * 1.3;
          const sc = bd.size * (0.55 + hash(tx, ty, S + 104 + i) * 0.2);
          if (fits(kind, bx, by, sc)) put({ kind, x: bx, y: by, tx: Math.round(bx), ty: Math.round(by), yaw: a * 3, scale: sc, tilt: 0, sink: 0.08 * sc });
        });
        keepOuts.push({ x, y });
        break;
      }
    }
  };

  const clusters = (o: ClusterOptions) => {
    const CELL = o.cell ?? 4;
    const regionCell = o.regionCell ?? 11;
    const hierarchy = o.hierarchy ?? [1.0, 0.72, 0.72, 0.5, 0.5];
    const fadeIn = hub?.fadeIn;
    const mixOf = new Map<string, string>();
    for (let cy = Math.floor(y0 / CELL); cy <= Math.ceil(y1 / CELL); cy++) for (let cx = Math.floor(x0 / CELL); cx <= Math.ceil(x1 / CELL); cx++) {
      const tx = Math.round((cx + 0.1 + hash(cx, cy, S + 50) * 0.8) * CELL);
      const ty = Math.round((cy + 0.1 + hash(cx, cy, S + 51) * 0.8) * CELL);
      if (!inside(tx, ty)) continue;
      const c = ctx(tx, ty);
      if (c.blocked) continue;
      const context = o.contexts.find((k) => k.when(c, ctx))?.id;
      if (context === undefined) continue;
      const dressing = o.dressing[context];
      if (!dressing) continue;
      // Regional gate (some areas dressed, others plain) × the hub fade × village thinning.
      const region = valueNoise(tx, ty, S + 52, regionCell);
      const fade = fadeIn ? smoothstep(fadeIn[0], fadeIn[1], hubD(tx, ty)) : 1;
      const villageThin = (1 - field.influence(tx, ty)) ** 2;
      const chance = dressing.chance * (0.35 + region * 1.1) * fade * villageThin;
      if (hash(cx, cy, S + 53) > chance) continue;

      // Only mixes whose hero is enabled are in play, so a context's choices don't shift until a new model lands.
      const mixes = dressing.mixes.filter((m) => enabled(def(kinds, m.kinds[0]!)));
      if (!mixes.length) continue;
      let mi = Math.floor(hash(cx, cy, S + 54) * mixes.length);
      const id = (i: number) => `${context}#${i}`;
      for (let t = 0; t < mixes.length; t++) {
        const clash = mixOf.get(tileKey(cx - 1, cy)) === id(mi) || mixOf.get(tileKey(cx, cy - 1)) === id(mi);
        if (!clash) break;
        mi = (mi + 1) % mixes.length;
      }
      mixOf.set(tileKey(cx, cy), id(mi));
      const mix = mixes[mi]!;
      const count = mix.counts[Math.floor(hash(cx, cy, S + 55) * mix.counts.length)]!;

      const ox = tx + (hash(cx, cy, S + 56) - 0.5) * 0.6;
      const oy = ty + (hash(cx, cy, S + 57) - 0.5) * 0.6;
      const w0 = c.waterSides[0];
      const waterDir = w0 ? Math.atan2(w0[1], w0[0]) : null;
      let placed = 0;
      for (let attempt = 0; placed < count && attempt < count * 14; attempt++) {
        const kind = mix.kinds[placed % mix.kinds.length]!;
        const d = def(kinds, kind);
        if (!enabled(d)) { placed++; continue; }
        const rank = hierarchy[Math.min(placed, hierarchy.length - 1)]!;
        const jitter = 0.88 + hash(cx * 31 + attempt, cy, S + 58) * 0.24;
        const scale = d.size * rank * jitter;
        // The hero sits at the centre; the rest spiral out (golden angle) with a hashed radius.
        const a = attempt * 2.39996 + hash(cx, cy, S + 59) * Math.PI * 2;
        const dist = placed === 0 && attempt === 0 ? 0 : mix.spread * (0.35 + 0.65 * Math.sqrt(hash(cx + attempt, cy, S + 60)));
        let x = ox + Math.cos(a) * dist;
        let y = oy + Math.sin(a) * dist;
        if (d.bank) {
          // Pull toward the bank of the tile it lands on.
          const rt = ctx(Math.round(x), Math.round(y));
          if (rt.waterSides.length) {
            const [dx, dy] = rt.waterSides[Math.floor(hash(cx + attempt, cy, S + 61) * rt.waterSides.length)]!;
            x = Math.round(x) + dx * (0.28 + hash(cx + attempt, cy, S + 62) * 0.12) + dy * (hash(cx + attempt, cy, S + 63) - 0.5) * 0.6;
            y = Math.round(y) + dy * (0.28 + hash(cx + attempt, cy, S + 64) * 0.12) + dx * (hash(cx + attempt, cy, S + 65) - 0.5) * 0.6;
          }
        }
        if (!fits(kind, x, y, scale)) continue;
        const tx2 = Math.round(x), ty2 = Math.round(y);
        let yaw = hash(cx + attempt, cy, S + 66) * Math.PI * 2;
        let tilt = 0;
        if (d.faceWater !== undefined && waterDir !== null) yaw = -waterDir + (hash(cx + attempt, cy, S + 67) - 0.5) * d.faceWater;
        if (d.alongEdge) {
          // Along the edge: perpendicular to the direction of the open neighbours.
          const [ex, ey] = openSide(ctx, tx2, ty2);
          if (ex || ey) yaw = -Math.atan2(ey, ex) + Math.PI / 2 + (hash(cx + attempt, cy, S + 68) - 0.5) * 0.5;
          tilt = 0.04 + hash(cx + attempt, cy, S + 69) * 0.06;
        } else if (d.tilt) tilt = (hash(cx + attempt, cy, S + 70) - 0.5) * d.tilt;
        const sink = d.sinkPerScale ? d.sinkPerScale * scale : (d.sink ?? 0.02);
        put({ kind, x, y, tx: tx2, ty: ty2, yaw, scale, tilt, sink });
        placed++;
      }
    }
  };

  return {
    ...placer,
    run() {
      for (const p of village.props) if (inside(p.tx, p.ty) && enabled(def(kinds, p.kind)) && !reserved.has(tileKey(p.tx, p.ty))) put(p);
      opts.afterVillage?.(placer);
      if (opts.gardens) gardens(opts.gardens);
      if (opts.craters) craters(opts.craters);
      if (opts.finds) finds(opts.finds);
      if (opts.clusters) clusters(opts.clusters);
      return out;
    },
  };
}
