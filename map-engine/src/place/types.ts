/**
 * What an app hands `place`: a small view of its tiles (the MapView sketch in CLAUDE.md, cut to what placement
 * reads) and a table of its own prop kinds. The engine never names a model; it returns where each kind stands.
 */

/** A tile, in the app's own words. */
export interface PlaceTile {
  /** Whole height step. */
  level: number;
  /** Finer elevation (Tome's), for slopes on rolling ground; defaults to `level`. */
  fine?: number;
  /** The app's ground name ("grass", a biome id…); rules test it, the engine only asks `wood` / `rock` about it. */
  ground: string;
  water: boolean;
  /** Truthy on a ramp tile (Starfall's slopes): kept clear. */
  ramp?: unknown;
  /** A road or path people walk on (Starfall: its roads and dirt): kept clear, and lanterns and signposts find it. */
  road?: boolean;
  /** Footprints, plinths, walls: nothing stands here. */
  blocked?: boolean;
}

export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PlaceView {
  /** Tiles props may stand on (inclusive). `tile` is also asked about a few tiles past them (neighbourhoods). */
  bounds: Bounds;
  /** The map's seed: every placement hashes (x, y, a salt shifted by it). */
  seed: number;
  tile(x: number, y: number): PlaceTile;
}

/** "nature" thins out in villages; "village" is the dressing round buildings; "landmark" is rare and spaced. */
export type PropCategory = "nature" | "landmark" | "village";

/** A tile's neighbourhood as the ecology rules see it (see ecology.ts). */
export interface TileContext {
  x: number;
  y: number;
  tile: PlaceTile;
  /** Kept clear of everything: water, roads, ramps, blocked or reserved tiles, the hub's clearing. */
  blocked: boolean;
  /** This tile is woodland / rock (the app's `wood` / `rock` tests). */
  wood: boolean;
  rock: boolean;
  /** The sides (dx, dy) with water across them, in the order +x, −x, +y, −y. */
  waterSides: Array<[number, number]>;
  /** Wood tiles among the 8 neighbours, and within Chebyshev 2 and 3 (counting itself). */
  woodN: number;
  wood2: number;
  wood3: number;
  /** Rock tiles among the 8 neighbours. */
  rockN: number;
  /** A dry neighbour a whole level or more up or down: the ground breaks here. */
  cliff: boolean;
  /** Highest and lowest level among the 8 neighbours (water included). */
  highest: number;
  lowest: number;
  /** Steepest rise or drop to a dry neighbour, in `fine` units (levels when the app gives none). */
  slope: number;
}

/** May a prop stand here? `at` reads any other tile's context (for rules about the neighbours). */
export type Rule = (c: TileContext, at: (x: number, y: number) => TileContext) => boolean;

/** One of the app's prop kinds. Sizes are in tiles. */
export interface PropKindDef {
  /** Default "nature". */
  category?: PropCategory;
  /** Placed at all (default true): a kind without a model yet stays off, and mixes led by it drop out. */
  enabled?: boolean;
  /** Hero size: the scale applied to the app's normalised model. */
  size: number;
  /** Personal space as a fraction of size: no other prop's centre comes closer than rA·scaleA + rB·scaleB. */
  radius: number;
  /** Where it grows (beyond not being blocked). Default: anywhere. */
  where?: Rule;
  /** Pulled to the water side of the tile it lands on, and may stand on a tile's lip (reeds). */
  bank?: boolean;
  /** Turns to face the water its cluster grows by, with this much yaw jitter in radians (reeds 0.8). */
  faceWater?: number;
  /** Lies along a wood's edge, leaning slightly (logs). */
  alongEdge?: boolean;
  /** Random lean, up to half this either way (boulders). */
  tilt?: number;
  /** How far the base sinks below the tile top: `sink` plus `sinkPerScale` × scale (default 0.02 + 0). */
  sink?: number;
  sinkPerScale?: number;
}

export type PropKinds = Record<string, PropKindDef>;

/** A placed prop. */
export interface PropInstance {
  kind: string;
  /** Tile-space position (continuous; tile (tx, ty) spans tx ± 0.5). */
  x: number;
  y: number;
  /** The tile it stands on (its top is the ground height). */
  tx: number;
  ty: number;
  /** Radians about the vertical (0 faces +y). */
  yaw: number;
  /** Scale applied to the normalised model. */
  scale: number;
  /** Lean in radians about the prop's own horizontal axis. */
  tilt: number;
  /** How far the base sinks below the tile top, in world units. */
  sink: number;
}
