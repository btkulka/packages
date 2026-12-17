/**
 * The village field and village dressing (ported from Starfall's v2/villagePlacement.ts).
 *
 * "Are we in a village?": every tile within `radius` tiles (Chebyshev) of any construction footprint. Chebyshev,
 * not path distance, because a village's dressing belongs to the ground round its buildings whether or not anyone
 * can walk there directly, it matches the grid's squares, and it is cheap per tile. Influence is 1 at a wall,
 * easing to 0 just past `radius`. Footprints within 2 × radius of each other form one village.
 *
 * Dressing, per village with at least one home (each part is a role the app gives a kind to; omit a role to skip
 * it): a `heart` (Starfall's shrine) on an open spot between buildings toward the hub; against the walls that
 * aren't the door's a `wallAlong` (woodpile, lying along the wall) and a `wallFacing` (crates), a `barrow` beside
 * the first; `fence` runs along the sides of front yards (or a garden plot beside the house); `verge` lights
 * (lanterns) on road verges near the doors, spaced and alternating sides; `junction` posts (signposts) beside road
 * forks near the village's edge; a `farm` corner (haystacks) on open grass at the edge away from the hub and the
 * roads; a `waterside` piece (trough) by water, or by the farm corner.
 */
import { chebyshev, tileKey, SIDE_DELTA, type Side, type Step } from "../core/grid.js";
import { hash, seedShift, smoothstep } from "../core/noise.js";
import { N4, N8 } from "./ecology.js";
import type { PlaceTile, PlaceView, PropInstance, PropKinds } from "./types.js";

/** A building's ground: tiles (x, y)…(x+w−1, y+h−1), the side its door faces, and whether people live there. */
export interface Footprint {
  x: number;
  y: number;
  w: number;
  h: number;
  door?: Side;
  /** A dwelling: gets a front yard and wall dressing, and makes its group a village (a lone work site is not). */
  home?: boolean;
}

/** Chebyshev distance from a tile to a footprint (0 on it). */
export function chebTo(f: Footprint, x: number, y: number): number {
  const dx = x < f.x ? f.x - x : x > f.x + f.w - 1 ? x - (f.x + f.w - 1) : 0;
  const dy = y < f.y ? f.y - y : y > f.y + f.h - 1 ? y - (f.y + f.h - 1) : 0;
  return Math.max(dx, dy);
}

/** The row of tiles just outside a footprint's `side`, in increasing coordinate (a yard, or a wall's outside). */
export function sideTiles(f: Footprint, side: Side): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (side === "+x" || side === "-x") for (let i = 0; i < f.h; i++) out.push([side === "+x" ? f.x + f.w : f.x - 1, f.y + i]);
  else for (let i = 0; i < f.w; i++) out.push([f.x + i, side === "+y" ? f.y + f.h : f.y - 1]);
  return out;
}

/** A home's front yard: the row in front of its door (none without a door). */
export const yardOf = (f: Footprint): Array<[number, number]> => (f.door ? sideTiles(f, f.door) : []);

export interface VillageField {
  footprints: Footprint[];
  /** Footprints grouped into villages (within 2 × radius of each other), in footprint order. */
  villages: Footprint[][];
  /** Chebyshev distance to the nearest footprint (Infinity when there is none). */
  dist(x: number, y: number): number;
  /** 1 at a wall, easing to 0 just past the radius. */
  influence(x: number, y: number): number;
  /** Within the radius of construction. */
  inVillage(x: number, y: number): boolean;
}

/** Starfall's village radius. */
export const VILLAGE_R = 5;

/** The village field for any set of construction footprints. */
export function villageField(footprints: Footprint[], radius = VILLAGE_R): VillageField {
  const dist = (x: number, y: number) => {
    let best = Infinity;
    for (const f of footprints) best = Math.min(best, chebTo(f, x, y));
    return best;
  };
  // Union-find over footprints: one village per connected group.
  const parent = footprints.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < footprints.length; i++) for (let k = i + 1; k < footprints.length; k++) {
    const a = footprints[i]!, b = footprints[k]!;
    const gap = Math.max(
      Math.max(a.x - (b.x + b.w - 1), b.x - (a.x + a.w - 1), 0),
      Math.max(a.y - (b.y + b.h - 1), b.y - (a.y + a.h - 1), 0),
    );
    if (gap <= radius * 2) parent[find(i)] = find(k);
  }
  const groups = new Map<number, Footprint[]>();
  footprints.forEach((f, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(f);
    else groups.set(r, [f]);
  });
  return {
    footprints,
    villages: [...groups.values()],
    dist,
    influence: (x, y) => 1 - smoothstep(1, radius + 1, dist(x, y)),
    inVillage: (x, y) => dist(x, y) <= radius,
  };
}

/** Yaw that turns a model's front (+y in tile space) toward (dx, dy). */
export const faceYaw = (dx: number, dy: number): number => Math.atan2(dx, dy);
/** Yaw that lays a model's long axis (+x) along (dx, dy). */
export const alongYaw = (dx: number, dy: number): number => Math.atan2(-dy, dx);

/** Which of the app's kinds plays each part of the dressing. */
export interface VillageRoles {
  heart?: string;
  wallAlong?: string;
  wallFacing?: string;
  barrow?: string;
  fence?: string;
  verge?: string;
  junction?: string;
  farm?: string;
  waterside?: string;
}

export interface VillageOptions {
  roles: VillageRoles;
  /** Chebyshev reach of the field (default 5). */
  radius?: number;
  /** Base salt, shifted by the view's seed (default Starfall's 9300). */
  salt?: number;
  /** The seed `seedShift` leaves alone (default 1, Starfall's original world). */
  identitySeed?: number;
  /** The map's focal point (Starfall's idol): the heart leans toward and faces it, the farm corner keeps away. */
  hub?: Step;
  /** No dressing within this Chebyshev distance of the hub (Starfall's grove ring, 4). */
  hubClear?: number;
  /** More ground kept clear for people, as "x,y" keys: the lanes, a villager's walk. */
  keep?: Iterable<string>;
  /** Ground no dressing stands on beyond water, roads and ramps (Starfall: forest, which hides it). */
  wild?: (t: PlaceTile) => boolean;
  /** Open ground the heart and the farm corner want (default: ground "grass"). */
  open?: (t: PlaceTile) => boolean;
  /** A prop here would hide something the camera must see (Starfall: tall props in front of the idol). */
  occludes?: (kind: string, x: number, y: number) => boolean;
  /** Spacing range between verge lights along a road, and at most this many per home (default [3, 4.5], 2). */
  vergeGap?: readonly [number, number];
  vergePerHome?: number;
  /** At most this many dressing props on one tile (default 2). */
  tileCap?: number;
}

export interface VillageLayout {
  props: PropInstance[];
  field: VillageField;
  /** Tiles kept clear for people: footprints, yards, `keep`. */
  kept: Set<string>;
}

/** The village dressing round `footprints` (homes and work sites). */
export function villageDressing(view: Pick<PlaceView, "tile" | "seed">, footprints: Footprint[], kinds: PropKinds, opts: VillageOptions): VillageLayout {
  const R = opts.radius ?? VILLAGE_R;
  const S = seedShift(opts.salt ?? 9300, view.seed, opts.identitySeed ?? 1);
  const roles = opts.roles;
  const hub = opts.hub;
  const hubClear = opts.hubClear ?? -1;
  const wild = opts.wild ?? (() => false);
  const openGround = opts.open ?? ((t: PlaceTile) => t.ground === "grass");
  const gap = opts.vergeGap ?? [3, 4.5];
  const cap = opts.tileCap ?? 2;
  const field = villageField(footprints, R);
  const out: PropInstance[] = [];
  const cache = new Map<string, PlaceTile>();
  const tile = (x: number, y: number) => {
    const k = tileKey(x, y);
    let t = cache.get(k);
    if (!t) cache.set(k, (t = view.tile(x, y)));
    return t;
  };
  const isWay = (x: number, y: number) => !!tile(x, y).road;

  const kept = new Set<string>();
  for (const f of footprints) for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) kept.add(tileKey(x, y));
  for (const f of footprints) if (f.home) for (const [x, y] of yardOf(f)) kept.add(tileKey(x, y));
  for (const k of opts.keep ?? []) kept.add(k);

  /** Can a dressing prop stand on this tile at all? */
  const clear = (x: number, y: number) => {
    if (!field.inVillage(x, y) || kept.has(tileKey(x, y))) return false;
    const t = tile(x, y);
    if (t.water || wild(t) || t.road || t.ramp || t.blocked) return false;
    if (hub && chebyshev(x, y, hub.x, hub.y) <= hubClear) return false;
    return true;
  };
  /** A tile whose four neighbours are at its height (no cliff lip to sit on). */
  const level = (x: number, y: number) => N4.every(([dx, dy]) => tile(x + dx, y + dy).level === tile(x, y).level || tile(x + dx, y + dy).water);

  const perTile = new Map<string, number>();
  const room = (kind: string, x: number, y: number, scale: number) => {
    const r = kinds[kind]!.radius * scale;
    for (const p of out) if (Math.hypot(p.x - x, p.y - y) < r + kinds[p.kind]!.radius * p.scale) return false;
    return true;
  };
  const put = (kind: string | undefined, x: number, y: number, yaw: number, rank = 1, tilt = 0): boolean => {
    if (kind === undefined) return false;
    const tx = Math.round(x), ty = Math.round(y);
    if (!clear(tx, ty)) return false;
    if ((perTile.get(tileKey(tx, ty)) ?? 0) >= cap) return false;
    const jitter = 0.92 + hash(Math.round(x * 7), Math.round(y * 7), S + 1) * 0.16;
    const scale = kinds[kind]!.size * rank * jitter;
    if (!room(kind, x, y, scale)) return false;
    if (opts.occludes?.(kind, x, y)) return false;
    out.push({ kind, x, y, tx, ty, yaw: yaw + (hash(tx, ty, S + 2) - 0.5) * 0.18, scale, tilt, sink: 0.02 });
    perTile.set(tileKey(tx, ty), (perTile.get(tileKey(tx, ty)) ?? 0) + 1);
    return true;
  };

  for (const village of field.villages) {
    const homes = village.filter((f) => f.home);
    if (!homes.length) continue;
    const vx = village.reduce((a, f) => a + f.x + f.w / 2 - 0.5, 0) / village.length;
    const vy = village.reduce((a, f) => a + f.y + f.h / 2 - 0.5, 0) / village.length;
    const hx = hub?.x ?? vx, hy = hub?.y ?? vy;
    const own = villageField(village, R);
    const area: Array<[number, number]> = [];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const f of village) {
      minX = Math.min(minX, f.x - R); maxX = Math.max(maxX, f.x + f.w - 1 + R);
      minY = Math.min(minY, f.y - R); maxY = Math.max(maxY, f.y + f.h - 1 + R);
    }
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) if (own.inVillage(x, y)) area.push([x, y]);
    const vs = hash(Math.round(vx), Math.round(vy), S + 3);

    // 1) The heart: an open spot between buildings, leaning toward the hub, facing it.
    if (roles.heart) {
      let best: [number, number] | null = null;
      let bestScore = Infinity;
      for (const [x, y] of area) {
        const d = own.dist(x, y);
        if (d < 1 || d > 3 || !clear(x, y) || !level(x, y) || !openGround(tile(x, y))) continue;
        const open = N8.filter(([dx, dy]) => clear(x + dx, y + dy)).length;
        if (open < 5) continue;
        const nearHomes = village.filter((f) => chebTo(f, x, y) <= 4).length;
        const score = Math.hypot(x - vx, y - vy) * 0.6 + Math.hypot(x - hx, y - hy) * 0.35 - Math.min(nearHomes, 3) * 1.2 - open * 0.15
          + hash(x, y, S + 4) * 0.8;
        if (score < bestScore) { bestScore = score; best = [x, y]; }
      }
      if (best) {
        const [x, y] = best;
        put(roles.heart, x + (hash(x, y, S + 5) - 0.5) * 0.2, y + (hash(x, y, S + 6) - 0.5) * 0.2, faceYaw(-(x - hx), -(y - hy)));
      }
    }

    // 2) Against the walls: one prop along a side wall, another on the other side or the back; a barrow beside the first.
    for (const c of homes) {
      const door = c.door ?? "+y";
      const [ddx, ddy] = SIDE_DELTA[door];
      const walls = (Object.keys(SIDE_DELTA) as Side[])
        .filter((s) => s !== door)
        .map((s) => {
          const [nx, ny] = SIDE_DELTA[s];
          return { side: s, n: [nx, ny] as [number, number], tiles: sideTiles(c, s), back: nx === -ddx && ny === -ddy };
        });
      const h = hash(c.x, c.y, S + 10);
      const order = h < 0.5 ? walls : [...walls].reverse();
      const wantWood = hash(c.x, c.y, S + 11) < 0.75;
      const wantCrates = !wantWood || hash(c.x, c.y, S + 12) < 0.7;
      let woodAt: { x: number; y: number; n: [number, number] } | null = null;
      const lean = (kind: string | undefined, along: boolean, wallList: typeof walls): { x: number; y: number; n: [number, number] } | null => {
        if (kind === undefined) return null;
        for (const w of wallList) {
          // The wall tile further from the door first (tucked toward the back corner).
          const tiles = [...w.tiles].sort((a, b) => (b[0] - c.x) * -ddx + (b[1] - c.y) * -ddy - ((a[0] - c.x) * -ddx + (a[1] - c.y) * -ddy));
          for (const [tx, ty] of tiles) {
            const x = tx - w.n[0] * 0.22 + (hash(tx, ty, S + 13) - 0.5) * 0.25 * Math.abs(w.n[1]);
            const y = ty - w.n[1] * 0.22 + (hash(tx, ty, S + 14) - 0.5) * 0.25 * Math.abs(w.n[0]);
            const yaw = along ? alongYaw(-w.n[1], w.n[0]) : faceYaw(w.n[0], w.n[1]);
            if (put(kind, x, y, yaw)) return { x, y, n: w.n };
          }
        }
        return null;
      };
      if (wantWood) woodAt = lean(roles.wallAlong, true, order.filter((w) => !w.back));
      if (wantCrates) lean(roles.wallFacing, false, order.filter((w) => w.back).concat(order.filter((w) => !w.back)));
      if (roles.barrow && hash(c.x, c.y, S + 15) < 0.7) {
        const tries: Array<[number, number, number]> = [];
        if (woodAt) {
          const along: [number, number] = [-woodAt.n[1], woodAt.n[0]];
          for (const s of [1.05, -1.05, 1.4, -1.4]) tries.push([woodAt.x + along[0] * s + woodAt.n[0] * 0.15, woodAt.y + along[1] * s + woodAt.n[1] * 0.15, faceYaw(woodAt.n[0], woodAt.n[1]) + 0.6]);
        }
        for (const [yx, yy] of yardOf(c)) for (const [sx, sy] of [[-ddy, ddx], [ddy, -ddx]] as const) {
          tries.push([yx + sx + ddx * 0.2, yy + sy + ddy * 0.2, faceYaw(ddx, ddy) + 0.9]);
        }
        for (let oy = -2; oy <= c.h + 1; oy++) for (let ox = -2; ox <= c.w + 1; ox++) {
          if (ox >= 0 && ox < c.w && oy >= 0 && oy < c.h) continue;
          tries.push([c.x + ox + (hash(ox, oy, S + 16) - 0.5) * 0.3, c.y + oy + (hash(oy, ox, S + 17) - 0.5) * 0.3, hash(ox, oy, S + 18) * Math.PI * 2]);
        }
        for (const [x, y, yaw] of tries) if (put(roles.barrow, x, y, yaw)) break;
      }
    }

    // 3) Fences along the sides of front yards (not every home): the walking line and the doorway stay open.
    if (roles.fence) for (const c of homes) {
      if (hash(c.x, c.y, S + 20) > 0.7) continue;
      const [ddx, ddy] = SIDE_DELTA[c.door ?? "+y"];
      let fenced = 0;
      const yard = yardOf(c);
      const flanks: Array<[number, number]> = [];
      for (const [yx, yy] of yard) {
        for (const [sx, sy] of [[-ddy, ddx], [ddy, -ddx]] as const) {
          const fx = yx + sx, fy = yy + sy;
          if (!yard.some(([ax, ay]) => ax === fx && ay === fy)) flanks.push([fx, fy]);
        }
      }
      for (const [fx, fy] of flanks) {
        const towardYard = yard.reduce((a, [yx, yy]) => [a[0] + yx - fx, a[1] + yy - fy] as [number, number], [0, 0] as [number, number]);
        const len = Math.hypot(towardYard[0], towardYard[1]) || 1;
        const x = fx + (towardYard[0] / len) * 0.34;
        const y = fy + (towardYard[1] / len) * 0.34;
        if (put(roles.fence, x, y, alongYaw(ddx, ddy))) fenced++;
      }
      // A yard that opens straight onto the road: fence a garden plot beside the house, two tiles out a side wall.
      if (fenced) continue;
      for (const [nx, ny] of [[-ddy, ddx], [ddy, -ddx]] as const) {
        const run: Array<[number, number]> = [];
        for (let i = 0; i < 2; i++) {
          const bx = c.x + (ddx === 0 ? i : 0) + (nx === 1 ? c.w - 1 : 0);
          const by = c.y + (ddy === 0 ? i : 0) + (ny === 1 ? c.h - 1 : 0);
          run.push([bx + nx * 2, by + ny * 2]);
        }
        for (const [fx, fy] of run) if (put(roles.fence, fx - nx * 0.3, fy - ny * 0.3, alongYaw(ddx, ddy))) fenced++;
        if (fenced) break;
      }
    }

    // 4) Verge lights on the roads near the doors, spaced, alternating sides.
    if (roles.verge) {
      type Cand = { x: number; y: number; wx: number; wy: number; door: number };
      const doors = homes.map((c) => yardOf(c)[0]).filter((d): d is [number, number] => !!d);
      const cands: Cand[] = [];
      for (const [x, y] of area) {
        if (!clear(x, y) || !level(x, y)) continue;
        const way = N4.find(([dx, dy]) => isWay(x + dx, y + dy));
        if (!way) continue;
        const door = Math.min(...doors.map(([dx, dy]) => Math.max(Math.abs(dx - x), Math.abs(dy - y))));
        if (door > 4) continue;
        cands.push({ x, y, wx: way[0], wy: way[1], door });
      }
      cands.sort((a, b) => a.door - b.door || hash(a.x, a.y, S + 30) - hash(b.x, b.y, S + 30));
      const most = homes.length * (opts.vergePerHome ?? 2);
      const lit: Cand[] = [];
      let last: Cand | null = null;
      const spaced = (k: Cand) => lit.every((l) => Math.hypot(l.x - k.x, l.y - k.y) >= gap[0]);
      while (lit.length < most) {
        let pick: Cand | undefined;
        if (last) {
          const lt: Cand = last;
          const next = cands.filter((k) => spaced(k) && Math.hypot(k.x - lt.x, k.y - lt.y) <= gap[1] + 0.6);
          pick = next.find((k) => k.wx === -lt.wx && k.wy === -lt.wy) ?? next[0];
        }
        pick ??= cands.find(spaced);
        if (!pick) break;
        const k: Cand = pick;
        if (put(roles.verge, k.x + k.wx * 0.3, k.y + k.wy * 0.3, faceYaw(k.wx, k.wy))) {
          lit.push(k);
          last = k;
        }
        cands.splice(cands.indexOf(k), 1);
      }
    }

    // 5) Junction posts at forks near the village's edge, on the corner beside, facing the crossing.
    if (roles.junction) {
      const junctions: Array<[number, number, number]> = [];
      for (const [x, y] of area) {
        if (!isWay(x, y)) continue;
        const arms = N4.filter(([dx, dy]) => isWay(x + dx, y + dy)).length;
        if (arms < 3) continue;
        const d = own.dist(x, y);
        if (d < 2) continue;
        junctions.push([x, y, d]);
      }
      junctions.sort((a, b) => b[2] - a[2] || hash(a[0], a[1], S + 40) - hash(b[0], b[1], S + 40));
      const posts: Array<[number, number]> = [];
      for (const [jx, jy] of junctions) {
        if (posts.length >= 2) break;
        if (posts.some(([px, py]) => Math.hypot(px - jx, py - jy) < 7)) continue;
        const corners = ([[1, 1], [1, -1], [-1, 1], [-1, -1]] as const)
          .map(([dx, dy]) => [jx + dx, jy + dy] as [number, number])
          .sort((a, b) => hash(a[0], a[1], S + 41) - hash(b[0], b[1], S + 41));
        for (const [cx, cy] of corners) {
          const x = cx + (jx - cx) * 0.3, y = cy + (jy - cy) * 0.3;
          if (put(roles.junction, x, y, faceYaw(jx - cx, jy - cy))) {
            posts.push([jx, jy]);
            break;
          }
        }
      }
    }

    // 6) The farm corner at the village edge away from the hub and the roads; the waterside piece by water.
    {
      let best: [number, number] | null = null;
      let bestScore = -Infinity;
      for (const [x, y] of area) {
        const d = own.dist(x, y);
        if (d < 2 || !clear(x, y) || !level(x, y) || !openGround(tile(x, y))) continue;
        const open = N8.filter(([dx, dy]) => clear(x + dx, y + dy)).length;
        if (open < 6) continue;
        let wayD = 4;
        for (let oy = -3; oy <= 3; oy++) for (let ox = -3; ox <= 3; ox++) if (isWay(x + ox, y + oy)) wayD = Math.min(wayD, Math.max(Math.abs(ox), Math.abs(oy)));
        const score = Math.hypot(x - hx, y - hy) * 0.5 + wayD * 0.9 + d * 0.4 + open * 0.2 + vs * 0.5 + hash(x, y, S + 50) * 0.6;
        if (score > bestScore) { bestScore = score; best = [x, y]; }
      }
      if (best && roles.farm) {
        const [fx, fy] = best;
        const n = hash(fx, fy, S + 51) < 0.55 ? 3 : 1;
        let made = 0;
        for (let i = 0; i < 12 && made < n; i++) {
          const a = i * 2.39996 + hash(fx, fy, S + 52) * Math.PI * 2;
          const r = i === 0 ? 0 : 1.05 + hash(fx + i, fy, S + 53) * 0.4;
          const rank = made === 0 ? 1 : 0.78;
          if (put(roles.farm, fx + Math.cos(a) * r, fy + Math.sin(a) * r, hash(fx + i, fy, S + 54) * Math.PI * 2, rank)) made++;
        }
      }
      if (roles.waterside) {
        let trough: [number, number, number] | null = null;
        let bestW = Infinity;
        for (const [x, y] of area) {
          if (!clear(x, y) || !level(x, y)) continue;
          const w = N4.find(([dx, dy]) => tile(x + dx, y + dy).water);
          if (!w) continue;
          const s = own.dist(x, y) + hash(x, y, S + 55);
          if (s < bestW) { bestW = s; trough = [x - w[0] * 0.1, y - w[1] * 0.1, alongYaw(-w[1], w[0])]; }
        }
        if (trough) put(roles.waterside, trough[0], trough[1], trough[2]);
        if (!out.some((p) => p.kind === roles.waterside && field.inVillage(p.tx, p.ty) && village.some((f) => chebTo(f, p.tx, p.ty) <= R)) && best) {
          for (const [dx, dy] of N8) if (put(roles.waterside, best[0] + dx * 1.3, best[1] + dy * 1.3, alongYaw(dx, dy))) break;
        }
      }
    }
  }
  return { props: out, field, kept };
}
