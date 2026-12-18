/**
 * Grid A*: 4 or 8 neighbours, a step-cost function, a rule for cutting diagonal corners, a bounded grid or an
 * unbounded one searched inside a window, arrival within a radius, and a cap on expanded tiles.
 *
 * One search covers both apps' copies with identical paths:
 * - Tome's maps/gen/pathfind.ts `aStar` (the defaults: octile heuristic, a diagonal may not squeeze between two
 *   blocked tiles, ties as the heap leaves them, a closed set);
 * - Starfall's world/pathfind.ts `findPath` (`corners: "allow"`, `heuristic: "chebyshev"`, `ties: "fifo"`,
 *   `reopen: true`, `windowPad`, `arriveRadius`, `maxExpanded`).
 * src/core/astar.test.ts runs both copies against this on random grids.
 *
 * Deterministic: neighbours in a fixed order (east, west, south, north, then SE, NE, SW, NW), no unordered
 * iteration, no Math.random.
 */
import type { Step } from "./grid.js";

/** The eight neighbours in search order: the four of `DIRS`, then the diagonals. */
export const NEIGHBORS_8: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/** Inclusive tile bounds. */
export interface GridBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Whether a diagonal step may pass the corner between its two orthogonal neighbours:
 * - "allow": always (Starfall);
 * - "one-open": unless both are blocked (Tome: no squeezing between two walls);
 * - "both-open": only when both are open (no cutting a wall's corner).
 * "Blocked" means the orthogonal step from the current tile costs Infinity (or is outside the bounds).
 */
export type CornerRule = "allow" | "one-open" | "both-open";

export type Heuristic = "octile" | "chebyshev" | "manhattan" | ((x: number, y: number, goal: Step) => number);

export interface GridAStarOptions {
  start: Step;
  goal: Step;
  /**
   * The cost of one step from (fx, fy) to its neighbour (tx, ty). Infinity, NaN or any non-finite value: can't.
   * The start tile itself is never checked, so a walker can always leave the tile it stands on.
   */
  cost: (fx: number, fy: number, tx: number, ty: number, diagonal: boolean) => number;
  /** Default 8. */
  neighbors?: 4 | 8;
  /** Default "one-open". Ignored with 4 neighbours. */
  corners?: CornerRule;
  /** Default "octile" with 8 neighbours, "manhattan" with 4. The named ones are scaled by `minStepCost`. */
  heuristic?: Heuristic;
  /** The cheapest straight step, so the heuristic stays admissible. Default 1. */
  minStepCost?: number;
  /** The grid. Start or goal outside it: null. Default: unbounded (then set `windowPad` or `maxExpanded`). */
  bounds?: GridBounds;
  /** Search only the start/goal bounding box padded by this many tiles (inside `bounds`). Default: no window. */
  windowPad?: number;
  /** Arrive on any tile within this Chebyshev distance of the goal. Default 0: on the goal. */
  arriveRadius?: number;
  /** Give up (null) after expanding this many tiles. Default Infinity. */
  maxExpanded?: number;
  /** Equal f: "heap" leaves them as the binary heap orders them (Tome), "fifo" pops the earlier push first (Starfall). Default "heap". */
  ties?: "heap" | "fifo";
  /** false: a closed set, a tile is expanded once (Tome). true: a cheaper route reopens it (Starfall). Default false. */
  reopen?: boolean;
}

export interface GridPath {
  /** Start first, arrival last. Just the start when it already arrives. */
  path: Step[];
  /** The summed step costs. */
  cost: number;
  /** Tiles expanded. */
  expanded: number;
}

interface Node {
  x: number;
  y: number;
  g: number;
  f: number;
  seq: number;
}

/** A* over a grid. Null when nothing within reach (bounds, window, cap) arrives. */
export function gridAStar(o: GridAStarOptions): GridPath | null {
  const { start, goal, cost } = o;
  const eight = (o.neighbors ?? 8) === 8;
  const corners = eight ? (o.corners ?? "one-open") : "allow";
  const min = o.minStepCost ?? 1;
  const arrive = o.arriveRadius ?? 0;
  const cap = o.maxExpanded ?? Infinity;
  const fifo = o.ties === "fifo";
  const reopen = o.reopen ?? false;

  let box: GridBounds | undefined = o.bounds;
  if (box && (!inBox(box, start.x, start.y) || !inBox(box, goal.x, goal.y))) return null;
  if (o.windowPad !== undefined) {
    const p = o.windowPad;
    const w = { minX: Math.min(start.x, goal.x) - p, minY: Math.min(start.y, goal.y) - p, maxX: Math.max(start.x, goal.x) + p, maxY: Math.max(start.y, goal.y) + p };
    box = box ? { minX: Math.max(box.minX, w.minX), minY: Math.max(box.minY, w.minY), maxX: Math.min(box.maxX, w.maxX), maxY: Math.min(box.maxY, w.maxY) } : w;
  }
  if (Math.max(Math.abs(start.x - goal.x), Math.abs(start.y - goal.y)) <= arrive) return { path: [{ x: start.x, y: start.y }], cost: 0, expanded: 0 };

  const h = heuristicFn(o.heuristic ?? (eight ? "octile" : "manhattan"), min, goal);
  // Numeric keys inside a box, string keys on an unbounded grid.
  const bx = box;
  const width = bx ? bx.maxX - bx.minX + 1 : 0;
  const key: (x: number, y: number) => number | string = bx ? (x, y) => (y - bx.minY) * width + (x - bx.minX) : (x, y) => `${x},${y}`;
  const inside = bx ? (x: number, y: number) => inBox(bx, x, y) : () => true;

  const g = new Map<number | string, number>();
  const parent = new Map<number | string, Node>();
  const closed = new Set<number | string>();
  const heap: Node[] = [];
  const less = fifo ? (a: Node, b: Node) => (a.f !== b.f ? a.f < b.f : a.seq < b.seq) : (a: Node, b: Node) => a.f < b.f;
  let seq = 0;

  const startNode: Node = { x: start.x, y: start.y, g: 0, f: h(start.x, start.y), seq: seq++ };
  g.set(key(start.x, start.y), 0);
  push(heap, startNode, less);

  const dirs = eight ? 8 : 4;
  let expanded = 0;
  while (heap.length) {
    const cur = pop(heap, less);
    const ck = key(cur.x, cur.y);
    if (reopen ? cur.g > (g.get(ck) ?? Infinity) : closed.has(ck)) continue;
    if (Math.max(Math.abs(cur.x - goal.x), Math.abs(cur.y - goal.y)) <= arrive) {
      const path: Step[] = [];
      for (let n: Node | undefined = cur; n; n = parent.get(key(n.x, n.y))) path.push({ x: n.x, y: n.y });
      path.reverse();
      return { path, cost: g.get(ck)!, expanded };
    }
    if (++expanded > cap) return null;
    if (!reopen) closed.add(ck);
    // The tile's best g, not the popped entry's: an older entry can pop first when float rounding ties their f.
    const cg = g.get(ck)!;

    for (let d = 0; d < dirs; d++) {
      const [dx, dy] = NEIGHBORS_8[d]!;
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!inside(nx, ny)) continue;
      const nk = key(nx, ny);
      if (!reopen && closed.has(nk)) continue;
      const diagonal = dx !== 0 && dy !== 0;
      if (diagonal && corners !== "allow") {
        const a = inside(nx, cur.y) && Number.isFinite(cost(cur.x, cur.y, nx, cur.y, false));
        const b = inside(cur.x, ny) && Number.isFinite(cost(cur.x, cur.y, cur.x, ny, false));
        if (corners === "one-open" ? !a && !b : !a || !b) continue;
      }
      const c = cost(cur.x, cur.y, nx, ny, diagonal);
      if (!Number.isFinite(c)) continue;
      const ng = cg + c;
      if (!(ng < (g.get(nk) ?? Infinity))) continue;
      g.set(nk, ng);
      parent.set(nk, cur);
      push(heap, { x: nx, y: ny, g: ng, f: ng + h(nx, ny), seq: seq++ }, less);
    }
  }
  return null;
}

/** The octile distance: diagonal steps at √2, straight at 1. */
export function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx), dy = Math.abs(ay - by);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}

/**
 * A binary min-heap of integer ids by a numeric key: Tome's maps/gen/heap.ts `MinHeap`, same sift order, so a
 * search built on it pops ties the same way. (`MinHeap` here is the string-keyed one the path network uses.)
 */
export class IdHeap {
  private ids: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.ids.length;
  }

  push(id: number, key: number): void {
    this.ids.push(id);
    this.keys.push(key);
    let i = this.ids.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= this.keys[i]!) break;
      this.swap(i, p);
      i = p;
    }
  }

  /** Removes and returns the id with the smallest key; undefined when empty. */
  pop(): number | undefined {
    if (this.ids.length === 0) return undefined;
    const top = this.ids[0];
    const lastId = this.ids.pop()!;
    const lastKey = this.keys.pop()!;
    if (this.ids.length > 0) {
      this.ids[0] = lastId;
      this.keys[0] = lastKey;
      const n = this.ids.length;
      for (let i = 0; ; ) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < n && this.keys[l]! < this.keys[m]!) m = l;
        if (r < n && this.keys[r]! < this.keys[m]!) m = r;
        if (m === i) break;
        this.swap(i, m);
        i = m;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.ids[a], this.ids[b]] = [this.ids[b]!, this.ids[a]!];
    [this.keys[a], this.keys[b]] = [this.keys[b]!, this.keys[a]!];
  }
}

function inBox(b: GridBounds, x: number, y: number): boolean {
  return x >= b.minX && y >= b.minY && x <= b.maxX && y <= b.maxY;
}

function heuristicFn(hr: Heuristic, min: number, goal: Step): (x: number, y: number) => number {
  if (typeof hr === "function") return (x, y) => hr(x, y, goal);
  const gx = goal.x, gy = goal.y;
  if (hr === "octile") {
    return (x, y) => {
      const dx = Math.abs(x - gx), dy = Math.abs(y - gy);
      return min * (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy));
    };
  }
  if (hr === "chebyshev") return (x, y) => min * Math.max(Math.abs(x - gx), Math.abs(y - gy));
  return (x, y) => min * (Math.abs(x - gx) + Math.abs(y - gy));
}

function push(a: Node[], n: Node, less: (a: Node, b: Node) => boolean): void {
  a.push(n);
  for (let i = a.length - 1; i > 0; ) {
    const p = (i - 1) >> 1;
    if (!less(a[i]!, a[p]!)) break;
    [a[i], a[p]] = [a[p]!, a[i]!];
    i = p;
  }
}

function pop(a: Node[], less: (a: Node, b: Node) => boolean): Node {
  const top = a[0]!;
  const last = a.pop()!;
  if (a.length) {
    a[0] = last;
    for (let i = 0; ; ) {
      const l = i * 2 + 1, r = l + 1;
      let m = i;
      if (l < a.length && less(a[l]!, a[m]!)) m = l;
      if (r < a.length && less(a[r]!, a[m]!)) m = r;
      if (m === i) break;
      [a[i], a[m]] = [a[m]!, a[i]!];
      i = m;
    }
  }
  return top;
}
