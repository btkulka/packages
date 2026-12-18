// Tome's aStar + MinHeap and Starfall's findPath, pasted verbatim (Dec 17 2026) apart from types and names, are the
// reference: gridAStar must return the same paths on random grids, ties included.
import { test } from "node:test";
import assert from "node:assert/strict";
import { IdHeap, gridAStar, octile, type GridAStarOptions } from "./astar.js";
import { mulberry32 } from "./rng.js";

type TilePoint = [number, number];

// ── notion-tome-adventures src/features/maps/gen/heap.ts ──
class TomeHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size(): number {
    return this.ids.length;
  }
  push(id: number, key: number): void {
    this.ids.push(id);
    this.keys.push(key);
    this.up(this.ids.length - 1);
  }
  pop(): number | undefined {
    if (this.ids.length === 0) return undefined;
    const top = this.ids[0];
    const lastId = this.ids.pop()!;
    const lastKey = this.keys.pop()!;
    if (this.ids.length > 0) {
      this.ids[0] = lastId;
      this.keys[0] = lastKey;
      this.down(0);
    }
    return top;
  }
  private up(i: number): void {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent]! <= this.keys[i]!) break;
      this.swap(i, parent);
      i = parent;
    }
  }
  private down(i: number): void {
    const n = this.ids.length;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let smallest = i;
      if (l < n && this.keys[l]! < this.keys[smallest]!) smallest = l;
      if (r < n && this.keys[r]! < this.keys[smallest]!) smallest = r;
      if (smallest === i) break;
      this.swap(i, smallest);
      i = smallest;
    }
  }
  private swap(a: number, b: number): void {
    [this.ids[a], this.ids[b]] = [this.ids[b]!, this.ids[a]!];
    [this.keys[a], this.keys[b]] = [this.keys[b]!, this.keys[a]!];
  }
}

// ── notion-tome-adventures src/features/maps/gen/pathfind.ts ──
const NEIGHBORS_8: TilePoint[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
interface TomeOpts {
  width: number;
  height: number;
  start: TilePoint;
  goal: TilePoint;
  stepCost: (from: number, to: number, diagonal: boolean) => number;
  minStepCost: number;
  diagonals?: boolean;
}
function tomeAStar(opts: TomeOpts): { path: TilePoint[]; cost: number } | null {
  const { width, height, start, goal, stepCost, minStepCost } = opts;
  const diagonals = opts.diagonals ?? true;
  const size = width * height;
  const startIdx = start[1] * width + start[0];
  const goalIdx = goal[1] * width + goal[0];
  const inBounds = ([x, y]: TilePoint) => x >= 0 && y >= 0 && x < width && y < height;
  if (!inBounds(start) || !inBounds(goal)) return null;
  if (startIdx === goalIdx) return { path: [start], cost: 0 };
  const g = new Float64Array(size).fill(Infinity);
  const came = new Int32Array(size).fill(-1);
  const closed = new Uint8Array(size);
  const heap = new TomeHeap();
  const gx = goal[0];
  const gy = goal[1];
  const heuristic = (idx: number) => {
    const dx = Math.abs((idx % width) - gx);
    const dy = Math.abs(Math.floor(idx / width) - gy);
    return minStepCost * (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy));
  };
  g[startIdx] = 0;
  heap.push(startIdx, heuristic(startIdx));
  while (heap.size > 0) {
    const current = heap.pop()!;
    if (current === goalIdx) break;
    if (closed[current]) continue;
    closed[current] = 1;
    const cx = current % width;
    const cy = Math.floor(current / width);
    for (let n = 0; n < (diagonals ? 8 : 4); n++) {
      const [dx, dy] = NEIGHBORS_8[n]!;
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const next = ny * width + nx;
      if (closed[next]) continue;
      const diagonal = dx !== 0 && dy !== 0;
      if (diagonal) {
        const a = cy * width + nx;
        const b = ny * width + cx;
        if (!Number.isFinite(stepCost(current, a, false)) && !Number.isFinite(stepCost(current, b, false))) continue;
      }
      const cost = stepCost(current, next, diagonal);
      if (!Number.isFinite(cost)) continue;
      const tentative = g[current]! + cost;
      if (tentative < g[next]!) {
        g[next] = tentative;
        came[next] = current;
        heap.push(next, tentative + heuristic(next));
      }
    }
  }
  if (!Number.isFinite(g[goalIdx]!)) return null;
  const path: TilePoint[] = [];
  for (let idx = goalIdx; idx !== -1; idx = came[idx]!) path.push([idx % width, Math.floor(idx / width)]);
  path.reverse();
  return { path, cost: g[goalIdx]! };
}

// ── starfall src/world/pathfind.ts ──
interface SfNode { x: number; y: number; g: number; f: number; seq: number }
const sfLess = (a: SfNode, b: SfNode): boolean => (a.f !== b.f ? a.f < b.f : a.seq < b.seq);
class SfHeap {
  private readonly a: SfNode[] = [];
  get size(): number {
    return this.a.length;
  }
  push(n: SfNode): void {
    const a = this.a;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!sfLess(a[i]!, a[p]!)) break;
      [a[i], a[p]] = [a[p]!, a[i]!];
      i = p;
    }
  }
  pop(): SfNode | undefined {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length && last) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && sfLess(a[l]!, a[m]!)) m = l;
        if (r < a.length && sfLess(a[r]!, a[m]!)) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m]!, a[i]!];
        i = m;
      }
    }
    return top;
  }
}
const cheb = (ax: number, ay: number, bx: number, by: number) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));
function starfallFindPath(
  start: { x: number; y: number },
  goal: { x: number; y: number },
  isWalkable: (x: number, y: number) => boolean,
  opts: { windowPad?: number; maxExpanded?: number; arriveRadius?: number } = {},
): Array<{ x: number; y: number }> | null {
  const pad = opts.windowPad ?? 16;
  const cap = opts.maxExpanded ?? 4096;
  const arrive = opts.arriveRadius ?? 0;
  if (cheb(start.x, start.y, goal.x, goal.y) <= arrive) return [];
  const minX = Math.min(start.x, goal.x) - pad;
  const maxX = Math.max(start.x, goal.x) + pad;
  const minY = Math.min(start.y, goal.y) - pad;
  const maxY = Math.max(start.y, goal.y) + pad;
  const inWindow = (x: number, y: number) => x >= minX && x <= maxX && y >= minY && y <= maxY;
  const key = (x: number, y: number) => `${x},${y}`;
  const gScore = new Map<string, number>();
  const parent = new Map<string, string>();
  const open = new SfHeap();
  let seq = 0;
  const startKey = key(start.x, start.y);
  gScore.set(startKey, 0);
  open.push({ x: start.x, y: start.y, g: 0, f: cheb(start.x, start.y, goal.x, goal.y), seq: seq++ });
  let expanded = 0;
  while (open.size) {
    const cur = open.pop()!;
    const curKey = key(cur.x, cur.y);
    if (cur.g > (gScore.get(curKey) ?? Infinity)) continue;
    if (cheb(cur.x, cur.y, goal.x, goal.y) <= arrive) {
      const path: Array<{ x: number; y: number }> = [];
      let k: string | undefined = curKey;
      while (k && k !== startKey) {
        const [x, y] = k.split(",").map(Number) as [number, number];
        path.push({ x, y });
        k = parent.get(k);
      }
      return path.reverse();
    }
    if (++expanded > cap) return null;
    for (const [dx, dy] of NEIGHBORS_8) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!inWindow(nx, ny) || !isWalkable(nx, ny)) continue;
      const nk = key(nx, ny);
      const g = cur.g + 1;
      if (g >= (gScore.get(nk) ?? Infinity)) continue;
      gScore.set(nk, g);
      parent.set(nk, curKey);
      open.push({ x: nx, y: ny, g, f: g + cheb(nx, ny, goal.x, goal.y), seq: seq++ });
    }
  }
  return null;
}

// ── the engine, called the way each app would ──
function asTome(o: TomeOpts) {
  const { width, height, stepCost } = o;
  const r = gridAStar({
    start: { x: o.start[0], y: o.start[1] },
    goal: { x: o.goal[0], y: o.goal[1] },
    bounds: { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1 },
    neighbors: (o.diagonals ?? true) ? 8 : 4,
    heuristic: "octile",
    minStepCost: o.minStepCost,
    cost: (fx, fy, tx, ty, d) => stepCost(fy * width + fx, ty * width + tx, d),
  });
  return r && { path: r.path.map((p): TilePoint => [p.x, p.y]), cost: r.cost };
}
function asStarfall(start: { x: number; y: number }, goal: { x: number; y: number }, walk: (x: number, y: number) => boolean, opts: { windowPad?: number; maxExpanded?: number; arriveRadius?: number } = {}) {
  const r = gridAStar({
    start, goal,
    cost: (_fx, _fy, tx, ty) => (walk(tx, ty) ? 1 : Infinity),
    corners: "allow", heuristic: "chebyshev", ties: "fifo", reopen: true,
    windowPad: opts.windowPad ?? 16, maxExpanded: opts.maxExpanded ?? 4096, arriveRadius: opts.arriveRadius ?? 0,
  });
  return r && r.path.slice(1);
}

/** A random W×H grid of terrain costs, some walls (Infinity), from a seed. */
function randomGrid(seed: number, w: number, h: number, wallP: number, flat: boolean): number[] {
  const r = mulberry32(seed);
  return Array.from({ length: w * h }, () => (r() < wallP ? Infinity : flat ? 1 : [1, 1, 1.5, 2, 3][Math.floor(r() * 5)]!));
}

test("matches Tome's aStar on 400 random grids: paths, costs, ties and unreachable", () => {
  let reached = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const r = mulberry32(seed * 7919);
    const w = 6 + Math.floor(r() * 30), h = 6 + Math.floor(r() * 30);
    const flat = seed % 3 === 0; // flat grids are all ties: the hardest case for order
    const grid = randomGrid(seed, w, h, 0.1 + r() * 0.3, flat);
    // Tome's costs: terrain at the destination, diagonals dearer (1.5 like tactical.ts, or √2 like editor/paths.ts)
    const diag = seed % 2 ? 1.5 : Math.SQRT2;
    const stepCost = (_from: number, to: number, diagonal: boolean) => grid[to]! * (diagonal ? diag : 1);
    const opts: TomeOpts = {
      width: w, height: h, stepCost, minStepCost: 1, diagonals: seed % 5 !== 0,
      start: [Math.floor(r() * w), Math.floor(r() * h)],
      goal: [Math.floor(r() * w), Math.floor(r() * h)],
    };
    const want = tomeAStar(opts);
    assert.deepEqual(asTome(opts), want, `seed ${seed}`);
    if (want) reached++;
  }
  assert.ok(reached > 200, `only ${reached} reachable: the test isn't testing much`);
});

test("matches Tome's aStar with a minStepCost below the cheapest step (editor/paths.ts uses 0.35)", () => {
  for (let seed = 1; seed <= 100; seed++) {
    const grid = randomGrid(seed + 1000, 24, 24, 0.2, false);
    const opts: TomeOpts = { width: 24, height: 24, start: [1, 2], goal: [20, 21], minStepCost: 0.35, stepCost: (_f, t, d) => grid[t]! * 0.7 * (d ? Math.SQRT2 : 1) };
    assert.deepEqual(asTome(opts), tomeAStar(opts), `seed ${seed}`);
  }
});

test("matches Starfall's findPath on 400 random unbounded worlds: window, arrive radius, cap", () => {
  let reached = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const r = mulberry32(seed * 104729);
    const salt = seed * 0x9e3779b1;
    const wallP = 0.15 + r() * 0.3;
    const walk = (x: number, y: number) => mulberry32((Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ salt) >>> 0)() >= wallP;
    const start = { x: Math.floor(r() * 40) - 20, y: Math.floor(r() * 40) - 20 };
    const goal = { x: start.x + Math.floor(r() * 30) - 15, y: start.y + Math.floor(r() * 30) - 15 };
    const opts = { windowPad: [16, 2, 6][seed % 3], arriveRadius: [0, 0, 1, 2][seed % 4], maxExpanded: seed % 7 === 0 ? 40 : 4096 };
    const want = starfallFindPath(start, goal, walk, opts);
    assert.deepEqual(asStarfall(start, goal, walk, opts), want, `seed ${seed}`);
    if (want?.length) reached++;
  }
  assert.ok(reached > 150, `only ${reached} reached`);
});

test("4 neighbours never step diagonally; manhattan by default", () => {
  const r = gridAStar({ start: { x: 0, y: 0 }, goal: { x: 3, y: 2 }, neighbors: 4, bounds: { minX: 0, minY: 0, maxX: 5, maxY: 5 }, cost: () => 1 });
  assert.ok(r);
  assert.equal(r.cost, 5);
  for (let i = 1; i < r.path.length; i++) assert.equal(Math.abs(r.path[i]!.x - r.path[i - 1]!.x) + Math.abs(r.path[i]!.y - r.path[i - 1]!.y), 1);
});

test("corner rules: allow cuts, one-open squeezes past one wall, both-open goes round", () => {
  // . #
  // . .   from (0,0) to (1,1): the diagonal passes the wall at (1,0) and the open (0,1)
  const wall = (x: number, y: number) => x === 1 && y === 0;
  const base: GridAStarOptions = {
    start: { x: 0, y: 0 }, goal: { x: 1, y: 1 }, bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
    cost: (_fx, _fy, tx, ty, d) => (wall(tx, ty) ? Infinity : d ? Math.SQRT2 : 1),
  };
  assert.equal(gridAStar({ ...base, corners: "allow" })!.path.length, 2);
  assert.equal(gridAStar({ ...base, corners: "one-open" })!.path.length, 2);
  assert.deepEqual(gridAStar({ ...base, corners: "both-open" })!.path, [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]);
  // both orthogonals walled: only "allow" squeezes through
  const two = (x: number, y: number) => (x === 1 && y === 0) || (x === 0 && y === 1);
  const sealed: GridAStarOptions = { ...base, cost: (_fx, _fy, tx, ty, d) => (two(tx, ty) ? Infinity : d ? Math.SQRT2 : 1) };
  assert.equal(gridAStar({ ...sealed, corners: "allow" })!.path.length, 2);
  assert.equal(gridAStar({ ...sealed, corners: "one-open" }), null);
});

test("start or goal out of bounds is null; the start tile is never checked; arriving at once is just the start", () => {
  const b = { minX: 0, minY: 0, maxX: 4, maxY: 4 };
  assert.equal(gridAStar({ start: { x: -1, y: 0 }, goal: { x: 2, y: 2 }, bounds: b, cost: () => 1 }), null);
  const blockedStart = gridAStar({ start: { x: 0, y: 0 }, goal: { x: 2, y: 0 }, bounds: b, cost: (_fx, _fy, tx, ty) => (tx === 0 && ty === 0 ? Infinity : 1) });
  assert.equal(blockedStart?.cost, 2);
  assert.deepEqual(gridAStar({ start: { x: 1, y: 1 }, goal: { x: 2, y: 2 }, arriveRadius: 1, cost: () => 1 }), { path: [{ x: 1, y: 1 }], cost: 0, expanded: 0 });
});

test("a custom heuristic is called with the goal; octile() is the distance", () => {
  const seen: number[] = [];
  gridAStar({ start: { x: 0, y: 0 }, goal: { x: 2, y: 1 }, bounds: { minX: 0, minY: 0, maxX: 3, maxY: 3 }, cost: () => 1, heuristic: (x, y, g) => (seen.push(g.x), 0) });
  assert.ok(seen.length && seen.every((x) => x === 2));
  assert.equal(octile(0, 0, 3, 1), 3 + (Math.SQRT2 - 1));
});

test("IdHeap pops exactly as Tome's MinHeap, ties included", () => {
  const r = mulberry32(77);
  const a = new IdHeap(), b = new TomeHeap();
  for (let i = 0; i < 5000; i++) {
    if (r() < 0.6) {
      const k = Math.floor(r() * 20); // many ties
      a.push(i, k);
      b.push(i, k);
    } else assert.equal(a.pop(), b.pop());
    assert.equal(a.size, b.size);
  }
  while (b.size) assert.equal(a.pop(), b.pop());
  assert.equal(a.pop(), undefined);
});
