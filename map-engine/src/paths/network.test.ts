import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathNetwork, rampStep, walkwaysOf, type PathTile, type PathView } from "./index.js";
import { tileKey, type Side, type Step } from "../core/index.js";

// --- Starfall parity -----------------------------------------------------------------------------------------
// fixtures/starfall-seed-*.json are Starfall's real starter networks (fixtures/dump-starfall.mts): its tiles,
// blocked and flank sets, roots and ends, and what src/v2/pathNetwork.ts laid. The engine must lay the same.

interface Fixture {
  seed: number;
  radius: number;
  rows: string[];
  blocked: string[];
  flank: string[];
  roots: number[][];
  ends: number[][];
  outings: number[][];
  expect: {
    tiles: Array<[number, number, string]>;
    segments: number[][];
    stairs: unknown[];
    bridges: unknown[];
    ends: number[][];
  };
}

const GROUND: Record<string, string> = { g: "grass", f: "forest", d: "dirt", s: "sand", t: "stone", w: "water" };
/** Starfall names a ramp by its downhill facing; the engine by the side it rises toward. */
const RAMP: Record<string, Side> = { a: "-x", b: "-y", c: "+x", d: "+y" };

function starfallView(f: Fixture): PathView {
  const R = f.radius;
  return {
    inside: (x, y) => Math.abs(x) <= R && Math.abs(y) <= R,
    tile(x, y): PathTile {
      const row = f.rows[y + R]!;
      const c = row.slice((x + R) * 4, (x + R) * 4 + 4);
      const ground = GROUND[c[0]!]!;
      return { ground, water: ground === "water", level: parseInt(c[1]!, 36), ramp: RAMP[c[2]!], road: c[3] === "r" };
    },
  };
}

const pt = ([x, y]: number[]): Step => ({ x: x!, y: y! });

for (const seed of [1, 711022, 4242]) {
  test(`lays Starfall's network exactly (seed ${seed})`, () => {
    const f: Fixture = JSON.parse(readFileSync(new URL(`../../../fixtures/starfall-seed-${seed}.json`, import.meta.url), "utf8"));
    const net = pathNetwork(starfallView(f), {
      ends: [...f.ends.map(pt), ...f.outings.map(pt)],
      roots: f.roots.map(pt),
      blocked: f.blocked,
      flank: f.flank,
    });
    assert.deepEqual([...net.tiles.values()].map((t) => [t.x, t.y, t.kind]), f.expect.tiles);
    assert.deepEqual(net.segments.map(([a, b]) => [a.x, a.y, b.x, b.y]), f.expect.segments);
    assert.deepEqual(net.stairs, f.expect.stairs);
    assert.deepEqual(net.bridges, f.expect.bridges);
    assert.deepEqual(net.ends.map((e) => [e.x, e.y]), f.expect.ends);
  });
}

// --- Small maps ----------------------------------------------------------------------------------------------

/** A map from rows of characters: "." grass at level 0, digits are grass at that level, "~" water, "#" forest. */
function gridView(rows: string[]): PathView {
  return {
    inside: (x, y) => y >= 0 && y < rows.length && x >= 0 && x < rows[0]!.length,
    tile(x, y) {
      const c = rows[y]![x]!;
      if (c === "~") return { ground: "water", water: true, level: 0 };
      if (c === "#") return { ground: "forest", water: false, level: 0 };
      return { ground: "grass", water: false, level: c === "." ? 0 : Number(c) };
    },
  };
}

test("with no roots, the first end seeds the network and the rest join it", () => {
  const view = gridView(["........", "........", "........"]);
  const net = pathNetwork(view, { ends: [{ x: 0, y: 1 }, { x: 7, y: 1 }] });
  assert.deepEqual(net.ends, [{ x: 0, y: 1 }, { x: 7, y: 1 }]);
  for (let x = 0; x <= 7; x++) assert.ok(net.tiles.has(tileKey(x, 1)), `lane at ${x},1`);
  assert.equal(net.tiles.size, 8);
});

test("a later lane merges into an earlier one instead of running beside it", () => {
  const view = gridView(["..........", "..........", "..........", ".........."]);
  const net = pathNetwork(view, { ends: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 3 }] });
  // The third end drops straight down onto the first lane: 10 tiles of trunk plus 3 of branch.
  assert.equal(net.tiles.size, 13);
});

test("crosses a river by one bridge, and walkways put a deck on it", () => {
  const view = gridView(["...~~...", "...~~...", "...~~..."]);
  const net = pathNetwork(view, { ends: [{ x: 0, y: 1 }, { x: 7, y: 1 }] });
  assert.equal(net.bridges.length, 1);
  const b = net.bridges[0]!;
  // Laid from the end being joined (the far bank) back toward the network, so water runs in that order.
  assert.deepEqual(b.from, { x: 5, y: 1 });
  assert.deepEqual(b.water, [{ x: 4, y: 1 }, { x: 3, y: 1 }]);
  assert.equal(net.tiles.get(tileKey(3, b.from.y))?.kind, "bridge");
  const w = walkwaysOf(net);
  assert.ok(w.decks.has(tileKey(4, b.from.y)));
  assert.ok(w.links.has(`2,${b.from.y}>3,${b.from.y}`));
});

test("won't bridge more water than maxBridge", () => {
  const view = gridView(["..~~~~~..", "..~~~~~..", "..~~~~~.."]);
  const net = pathNetwork(view, { ends: [{ x: 0, y: 1 }, { x: 8, y: 1 }], costs: { maxBridge: 4 } });
  assert.deepEqual(net.ends, [{ x: 0, y: 1 }]);
  const wider = pathNetwork(view, { ends: [{ x: 0, y: 1 }, { x: 8, y: 1 }], costs: { maxBridge: 5 } });
  assert.equal(wider.bridges.length, 1);
});

test("climbs one level by stairs on the lower tile, never two", () => {
  const net = pathNetwork(gridView(["...111", "...111", "...111"]), { ends: [{ x: 0, y: 1 }, { x: 5, y: 1 }] });
  assert.equal(net.stairs.length, 1);
  const s = net.stairs[0]!;
  assert.deepEqual([s.x, s.toX, s.z], [2, 3, 0]);
  assert.equal(net.tiles.get(tileKey(2, s.y))?.kind, "stairs");
  const cliff = pathNetwork(gridView(["...222", "...222", "...222"]), { ends: [{ x: 0, y: 1 }, { x: 5, y: 1 }] });
  assert.equal(cliff.ends.length, 1);
});

test("goes round forest when the detour is short, and never through blocked tiles", () => {
  const view = gridView(["......", ".####.", "......"]);
  const net = pathNetwork(view, { ends: [{ x: 0, y: 1 }, { x: 5, y: 1 }] });
  for (let x = 1; x <= 4; x++) assert.ok(!net.tiles.has(tileKey(x, 1)), `no lane through the wood at ${x},1`);
  const walled = pathNetwork(gridView(["...", "...", "..."]), { ends: [{ x: 0, y: 1 }, { x: 2, y: 1 }], blocked: ["1,0", "1,1", "1,2"] });
  assert.equal(walled.ends.length, 1);
});

test("rampStep: level, or one level where the lower tile ramps toward the higher", () => {
  const lo = { x: 0, y: 0, level: 0, ground: "grass", water: false };
  const hi = { x: 1, y: 0, level: 1, ground: "grass", water: false };
  assert.equal(rampStep(lo, { ...hi, level: 0 }), true);
  assert.equal(rampStep(lo, hi), false);
  assert.equal(rampStep({ ...lo, ramp: "+x" }, hi), true);
  assert.equal(rampStep(hi, { ...lo, ramp: "+x" }), true);
  assert.equal(rampStep({ ...lo, ramp: "-x" }, hi), false);
  assert.equal(rampStep({ ...lo, ramp: "+x" }, { ...hi, level: 2 }), false);
});
