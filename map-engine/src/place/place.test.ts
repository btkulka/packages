import { test } from "node:test";
import assert from "node:assert/strict";
import {
  all, any, contextReader, nearWater, not, onGround, onSlope, openSide, pastWood, placeProps, villageDressing, villageField, VILLAGE_R, woodEdge,
  type PlaceTile, type PlaceView, type PropKinds,
} from "./index.js";

// A small app-shaped map, the way Tome would hand one over: its own ground names, fine elevation, a river.
//   x 0..39, y 0..39. River: x = 20..21. Wood ("taiga" counts as wood here): x <= 8. Hills: y >= 30, rising with y.
function testView(seed = 7): PlaceView {
  return {
    bounds: { x0: 0, y0: 0, x1: 39, y1: 39 },
    seed,
    tile(x, y): PlaceTile {
      if (x === 20 || x === 21) return { ground: "river", water: true, level: 0 };
      const fine = y >= 30 ? (y - 30) * 0.6 : 0;
      return { ground: x <= 8 ? "taiga" : "meadow", water: false, level: Math.floor(fine), fine };
    },
  };
}
const wood = (t: PlaceTile) => t.ground === "taiga";

const KINDS: PropKinds = {
  reeds: { size: 0.8, radius: 0.32, where: all(onGround("meadow"), nearWater), bank: true, faceWater: 0.8 },
  log: { size: 1.7, radius: 0.45, where: any(woodEdge(3), pastWood), alongEdge: true, sink: 0.05 },
  boulder: { size: 1.2, radius: 0.42, where: all(onSlope(0.5), not(nearWater)), tilt: 0.25, sinkPerScale: 0.08 },
  lamp: { category: "village", size: 0.5, radius: 0.2 },
};

const clusterOpts = {
  wood,
  clusters: {
    contexts: [
      { id: "bank", when: nearWater },
      { id: "edge", when: any(woodEdge(3), pastWood) },
      { id: "slope", when: onSlope(0.5) },
    ],
    dressing: {
      bank: { chance: 1, mixes: [{ kinds: ["reeds"], counts: [3, 5], spread: 1.5 }] },
      edge: { chance: 1, mixes: [{ kinds: ["log"], counts: [1], spread: 0.5 }] },
      slope: { chance: 1, mixes: [{ kinds: ["boulder"], counts: [1, 3], spread: 1.4 }] },
    },
  },
};

test("tile contexts: water sides, wood around, slopes", () => {
  const ctx = contextReader(testView(), { wood });
  const bank = ctx(19, 5);
  assert.deepEqual(bank.waterSides, [[1, 0]]);
  assert.equal(bank.blocked, false);
  assert.equal(ctx(20, 5).blocked, true, "water is kept clear");
  const edge = ctx(8, 5);
  assert.equal(edge.wood, true);
  assert.equal(edge.woodN, 5);
  assert.equal(ctx(7, 5).woodN, 8);
  assert.ok(Math.abs(ctx(12, 33).slope - 0.6) < 1e-9);
  assert.equal(ctx(12, 10).slope, 0);
});

test("reeds grow on banks and face the water; logs lie at the wood's edge; boulders sit on slopes", () => {
  const props = placeProps(testView(), KINDS, clusterOpts);
  const view = testView();
  const ctx = contextReader(view, { wood });
  const reeds = props.filter((p) => p.kind === "reeds");
  const logs = props.filter((p) => p.kind === "log");
  const boulders = props.filter((p) => p.kind === "boulder");
  assert.ok(reeds.length >= 10 && logs.length >= 3 && boulders.length >= 3, `${reeds.length} reeds, ${logs.length} logs, ${boulders.length} boulders`);
  for (const r of reeds) {
    const c = ctx(r.tx, r.ty);
    assert.ok(c.waterSides.length > 0, `reeds at ${r.tx},${r.ty} on a bank`);
    // Facing across the river (east or west) ± 0.4: the facing comes from the cluster centre's bank, so a member
    // that spills onto the far bank of this narrow river faces the way its cluster does (Starfall's rule).
    const off = Math.abs(Math.sin(r.yaw));
    assert.ok(off <= Math.sin(0.4) + 1e-9, `reeds at ${r.tx},${r.ty} face across the water`);
  }
  for (const l of logs) {
    assert.ok(l.tx >= 7 && l.tx <= 11, `log at ${l.tx},${l.ty} by the edge`);
    // The edge runs north-south: where the open side is +x, a log lies along y (yaw −atan2(0, 1) + π/2 ± 0.25).
    const [ex, ey] = openSide(ctx, l.tx, l.ty);
    if (ex === 1 && ey === 0) assert.ok(Math.abs(l.yaw - Math.PI / 2) <= 0.25 + 1e-9, `log at ${l.tx},${l.ty} lies along the edge`);
    assert.ok(l.tilt >= 0.04 && l.tilt <= 0.1);
  }
  for (const b of boulders) assert.ok(ctx(b.tx, b.ty).slope >= 0.5, `boulder at ${b.tx},${b.ty} on a slope`);
});

test("is deterministic for a seed, and a new seed dresses differently", () => {
  const a = placeProps(testView(7), KINDS, clusterOpts);
  assert.deepEqual(placeProps(testView(7), KINDS, clusterOpts), a);
  assert.notDeepEqual(placeProps(testView(8), KINDS, clusterOpts), a);
});

test("reserved tiles, the hub's clearing and disabled kinds stay empty", () => {
  const reserved = [];
  for (let y = 0; y <= 39; y++) reserved.push(`19,${y}`);
  const props = placeProps(testView(), { ...KINDS, log: { ...KINDS.log!, enabled: false } }, {
    ...clusterOpts,
    reserved,
    hub: { x: 30, y: 34, clear: 4 },
  });
  assert.ok(props.length > 0);
  for (const p of props) {
    assert.notEqual(p.tx, 19);
    assert.ok(Math.max(Math.abs(p.tx - 30), Math.abs(p.ty - 34)) > 4);
    assert.notEqual(p.kind, "log");
  }
});

test("the village field: Chebyshev reach, influence falling off, close footprints form one village", () => {
  const f = villageField([{ x: 0, y: 0, w: 2, h: 2 }]);
  assert.equal(f.inVillage(1, 1), true);
  assert.equal(f.inVillage(1 + VILLAGE_R, 1 + VILLAGE_R), true);
  assert.equal(f.inVillage(2 + VILLAGE_R, 0), false);
  assert.ok(f.influence(2, 0) > f.influence(4, 0));
  assert.equal(f.influence(VILLAGE_R + 2, 0), 0);
  assert.equal(f.influence(1, 1), 1);
  const two = villageField([{ x: 0, y: 0, w: 2, h: 2 }, { x: 6, y: 0, w: 3, h: 3 }, { x: 40, y: 40, w: 2, h: 2 }]);
  assert.equal(two.villages.length, 2);
  assert.equal(villageField([]).influence(0, 0), 0);
});

test("nature thins out in the village; the dressing keeps off yards, roads and water", () => {
  const view = testView();
  const footprints = [{ x: 26, y: 10, w: 2, h: 2, door: "-x" as const, home: true }, { x: 30, y: 12, w: 2, h: 2, door: "+y" as const, home: true }];
  const field = villageField(footprints);
  const props = placeProps(view, KINDS, { ...clusterOpts, village: { footprints, roles: { verge: "lamp", heart: "lamp" } } });
  for (const p of props.filter((q) => q.kind !== "lamp")) assert.ok(field.influence(p.tx, p.ty) <= 0.5, `${p.kind} at ${p.tx},${p.ty}`);
  const layout = villageDressing(view, footprints, KINDS, { roles: { heart: "lamp", farm: "lamp", waterside: "lamp" }, open: (t) => t.ground === "meadow" });
  assert.ok(layout.props.length > 0);
  for (const p of layout.props) {
    assert.ok(field.inVillage(p.tx, p.ty));
    assert.ok(!layout.kept.has(`${p.tx},${p.ty}`) && !view.tile(p.tx, p.ty).water);
  }
  assert.ok(layout.kept.has("25,10") && layout.kept.has("30,14"), "yards kept");
});
