/**
 * The ecology tests: what a tile's neighbourhood says about what would grow there. Each tile's context is
 * computed once (water on which sides, wood and rock around it, where the ground breaks), and rules are small
 * predicates over it, so an app writes "reeds on banks" as `nearWater` and "logs at a wood's edge" as `woodEdge()`.
 */
import { tileKey } from "../core/grid.js";
import type { PlaceTile, PlaceView, Rule, TileContext } from "./types.js";

export const N4: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
export const N8: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

export interface EcologyOptions {
  /** Woodland ground (default: ground "forest"). */
  wood?: (t: PlaceTile) => boolean;
  /** Rock ground (default: ground "stone"). */
  rock?: (t: PlaceTile) => boolean;
  /** Tiles nothing stands on, as "x,y" keys (footprints, yards, lanes). */
  reserved?: ReadonlySet<string>;
  /** Other tiles kept clear (a focal clearing). */
  clear?: (x: number, y: number) => boolean;
}

export const defaultWood = (t: PlaceTile): boolean => t.ground === "forest";
export const defaultRock = (t: PlaceTile): boolean => t.ground === "stone";

/** A memoised reader of tile contexts over `view` (tiles are read once each). */
export function contextReader(view: Pick<PlaceView, "tile">, opts: EcologyOptions = {}): (x: number, y: number) => TileContext {
  const wood = opts.wood ?? defaultWood;
  const rock = opts.rock ?? defaultRock;
  const reserved = opts.reserved;
  const cache = new Map<string, TileContext>();
  const tiles = new Map<string, PlaceTile>();
  const tile = (x: number, y: number): PlaceTile => {
    const k = tileKey(x, y);
    let t = tiles.get(k);
    if (!t) tiles.set(k, (t = view.tile(x, y)));
    return t;
  };
  return (x, y) => {
    const k = tileKey(x, y);
    const hit = cache.get(k);
    if (hit) return hit;
    const t = tile(x, y);
    const waterSides: Array<[number, number]> = [];
    for (const [dx, dy] of N4) if (tile(x + dx, y + dy).water) waterSides.push([dx, dy]);
    let woodN = 0, rockN = 0, cliff = false, highest = -Infinity, lowest = Infinity, slope = 0;
    const fine = t.fine ?? t.level;
    for (const [dx, dy] of N8) {
      const n = tile(x + dx, y + dy);
      if (wood(n)) woodN++;
      if (rock(n)) rockN++;
      if (!n.water && Math.abs(n.level - t.level) >= 1) cliff = true;
      if (!n.water) slope = Math.max(slope, Math.abs((n.fine ?? n.level) - fine));
      highest = Math.max(highest, n.level);
      lowest = Math.min(lowest, n.level);
    }
    let wood2 = 0, wood3 = 0;
    for (let oy = -3; oy <= 3; oy++) for (let ox = -3; ox <= 3; ox++) {
      if (!wood(tile(x + ox, y + oy))) continue;
      wood3++;
      if (Math.abs(ox) <= 2 && Math.abs(oy) <= 2) wood2++;
    }
    const blocked = t.water || !!t.road || !!t.ramp || !!t.blocked || !!opts.clear?.(x, y) || !!reserved?.has(k);
    const c: TileContext = { x, y, tile: t, blocked, wood: wood(t), rock: rock(t), waterSides, woodN, wood2, wood3, rockN, cliff, highest, lowest, slope };
    cache.set(k, c);
    return c;
  };
}

// --- rules ---------------------------------------------------------------------------------------------------

/** On one of these grounds (the app's names). */
export const onGround = (...names: string[]): Rule => (c) => names.includes(c.tile.ground);
/** On a bank: water across at least one side. */
export const nearWater: Rule = (c) => c.waterSides.length > 0;
/** Woodland with at most `maxWood` wooded neighbours: the wood's border and its gaps, where the camera sees in. */
export const woodEdge = (maxWood = 3): Rule => (c) => c.wood && c.woodN <= maxWood;
/** Open ground just past a wood: no wooded neighbour, but wood within three tiles. */
export const pastWood: Rule = (c) => !c.wood && c.woodN === 0 && c.wood3 >= 1;
/** Rock, or at least `minRock` rocky neighbours. */
export const rocky = (minRock = 1): Rule => (c) => c.rock || c.rockN >= minRock;
/** Where the ground breaks: rock, rocky neighbours, or a cliff's lip. */
export const brokenGround = (minRock = 1): Rule => (c) => c.rock || c.rockN >= minRock || c.cliff;
/** On a slope at least this steep (in `fine` units; with whole levels only, 1 means a cliff beside). */
export const onSlope = (min = 1): Rule => (c) => c.slope >= min;
/** Every neighbour at this tile's level. */
export const flat: Rule = (c) => c.highest === c.tile.level && c.lowest === c.tile.level;
export const all = (...rules: Rule[]): Rule => (c, at) => rules.every((r) => r(c, at));
export const any = (...rules: Rule[]): Rule => (c, at) => rules.some((r) => r(c, at));
export const not = (rule: Rule): Rule => (c, at) => !rule(c, at);

/** The open (non-wood) side of a wood-edge tile, as the sum of its open N4 directions ([0, 0] inside a wood). */
export function openSide(at: (x: number, y: number) => TileContext, x: number, y: number): [number, number] {
  let ex = 0, ey = 0;
  for (const [dx, dy] of N4) if (!at(x + dx, y + dy).wood) { ex += dx; ey += dy; }
  return [ex, ey];
}
