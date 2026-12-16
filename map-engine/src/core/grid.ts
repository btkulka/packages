/**
 * The grid every part of the engine works on: integer tiles, x east and y south (Starfall's grid x → world X,
 * grid y → world Z; Tome's columns and rows). An app describes its tiles to each part through a small view of its
 * own (paths' `PathView`), never by handing over its storage.
 */

export interface Step {
  x: number;
  y: number;
}

/** A side of a tile, as the direction to the neighbour across it. */
export type Side = "+x" | "-x" | "+y" | "-y";

export const SIDE_DELTA: Record<Side, readonly [number, number]> = { "+x": [1, 0], "-x": [-1, 0], "+y": [0, 1], "-y": [0, -1] };

/** The four cardinal neighbours, in the order every search visits them (order is part of determinism). */
export const DIRS: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** A tile's key in sets and maps: "x,y". */
export const tileKey = (x: number, y: number): string => `${x},${y}`;

/** The tile a key names. */
export function parseKey(k: string): Step {
  const i = k.indexOf(",");
  return { x: Number(k.slice(0, i)), y: Number(k.slice(i + 1)) };
}

/** Chebyshev distance: the number of king's moves between two tiles. */
export const chebyshev = (ax: number, ay: number, bx: number, by: number): number => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

/** `points` ordered nearest `hub` first (straight-line distance), ties broken on x then y. A new array. */
export function nearestFirst<T extends Step>(points: Iterable<T>, hub: Step = { x: 0, y: 0 }): T[] {
  return [...points].sort((a, b) => Math.hypot(a.x - hub.x, a.y - hub.y) - Math.hypot(b.x - hub.x, b.y - hub.y) || a.x - b.x || a.y - b.y);
}
