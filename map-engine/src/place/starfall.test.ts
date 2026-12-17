import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hash, type Side } from "../core/index.js";
import {
  any, chebTo, placeProps, pastWood, rocky, villageDressing, woodEdge,
  type Footprint, type PlaceOptions, type PlaceTile, type PlaceView, type PropInstance, type PropKindDef, type PropKinds, type Rule,
} from "./index.js";

// --- Starfall parity -----------------------------------------------------------------------------------------
// fixtures/starfall-props-seed-*.json are Starfall's real props for three seeds (fixtures/dump-starfall-props.mts):
// the tiles round the region, its cottages and production sites, the sets propsForRegion derives (reserved ground,
// lanes, the villager's loop), and what src/v2/propPlacement.ts propsForRegion(40) and villagePlacement.ts
// villageProps placed. The adapter below is what Starfall will hand the engine in wave 6.

interface Fixture {
  seed: number;
  radius: number;
  pad: number;
  rows: string[];
  cottages: Array<[number, number, number, Side]>;
  sites: Array<[string, number, number, number, Side, number, number]>;
  siteFootprints: Array<[number, number, number, number, Side]>;
  reserved: string[];
  lanes: string[];
  loop: string[];
  kinds: string[];
  expect: { props: number[][]; village: number[][] };
}

const GROUND: Record<string, string> = { g: "grass", f: "forest", d: "dirt", s: "sand", t: "stone", w: "water" };

function starfallView(f: Fixture): PlaceView {
  const R = f.radius + f.pad;
  return {
    bounds: { x0: -f.radius, y0: -f.radius, x1: f.radius, y1: f.radius },
    seed: f.seed,
    tile(x, y): PlaceTile {
      if (Math.abs(x) > R || Math.abs(y) > R) throw new Error(`tile ${x},${y} is outside the fixture`);
      const c = f.rows[y + R]!.slice((x + R) * 4, (x + R) * 4 + 4);
      const ground = GROUND[c[0]!]!;
      // Starfall keeps its roads and its dirt paths clear alike.
      return { ground, water: ground === "water", level: parseInt(c[1]!, 36), ramp: c[2] === "." ? undefined : c[2], road: c[3] === "r" || ground === "dirt" };
    },
  };
}

// Starfall's PROPS (src/v2/propPlacement.ts) with its allows() as rules. Models stay in Starfall.
const g = (c: Parameters<Rule>[0]) => c.tile.ground;
const shadeLover: Rule = (c) => (g(c) === "forest" && c.woodN <= 3) || (g(c) === "grass" && c.woodN === 0 && c.wood3 >= 1);
const grass: Rule = (c) => g(c) === "grass";
const kindsTable: Record<string, PropKindDef> = {
  boulder: { size: 1.35, radius: 0.42, where: (c) => ["grass", "stone", "sand", "forest"].includes(g(c)), tilt: 0.25, sinkPerScale: 0.08 },
  crystals: { size: 1.05, radius: 0.4, where: rocky(1) },
  log: { size: 1.7, radius: 0.45, where: any(woodEdge(3), pastWood), alongEdge: true, sink: 0.05 },
  reeds: { size: 0.8, radius: 0.32, where: (c) => c.waterSides.length > 0 && g(c) !== "stone", bank: true, faceWater: 0.8 },
  "star-fragment": { category: "landmark", size: 1.6, radius: 0.6, where: grass },
  stump: { size: 0.9, radius: 0.38, where: shadeLover },
  toadstools: { size: 0.65, radius: 0.3, where: shadeLover },
  "berry-bush": { enabled: false, size: 0.8, radius: 0.42, where: grass },
  "flower-bush": { enabled: false, size: 0.8, radius: 0.42, where: grass },
  shrub: { size: 1, radius: 0.44, where: (c) => g(c) === "grass" || (g(c) === "forest" && c.woodN <= 2) },
  juniper: { size: 1.15, radius: 0.44, where: (c) => g(c) !== "forest" && (g(c) === "stone" || g(c) === "sand" || c.rockN >= 1 || c.cliff) },
  "pampas-grass": { size: 0.9, radius: 0.34, where: (c) => g(c) === "sand" || (g(c) === "grass" && c.waterSides.length > 0), faceWater: 1.6 },
  tulips: { size: 0.55, radius: 0.36, where: (c) => g(c) === "grass" && c.woodN === 0 },
  hydrangea: { size: 0.95, radius: 0.44, where: (c) => g(c) === "grass" && c.wood3 >= 1 && c.woodN <= 2 },
  wildflowers: { enabled: false, size: 0.75, radius: 0.38, where: (c) => g(c) === "grass" && c.woodN === 0 },
  fern: { enabled: false, size: 0.8, radius: 0.38, where: (c) => (g(c) === "forest" && c.woodN <= 4) || (g(c) === "grass" && c.wood2 >= 1) },
  "hollow-stump": { size: 1, radius: 0.4, where: shadeLover },
  "slab-rocks": { size: 1.3, radius: 0.44, where: (c) => ["grass", "stone", "sand"].includes(g(c)), sinkPerScale: 0.08 },
  cobbles: { size: 0.95, radius: 0.42, where: (c) => ["grass", "stone", "sand"].includes(g(c)), sinkPerScale: 0.08 },
  "rock-spire": { enabled: false, size: 1.25, radius: 0.42, where: (c) => g(c) === "stone" || c.rockN >= 2 || (c.cliff && c.rockN >= 1), sinkPerScale: 0.08 },
  "standing-stone": { category: "landmark", size: 1.15, radius: 0.5, where: grass },
  "ruined-pillar": { category: "landmark", enabled: false, size: 1.4, radius: 0.55, where: grass },
  "campfire-ring": { category: "landmark", enabled: false, size: 1.5, radius: 0.6, where: grass },
  crates: { category: "village", size: 0.9, radius: 0.42 },
  fence: { category: "village", size: 1.1, radius: 0.3 },
  signpost: { category: "village", size: 0.72, radius: 0.26 },
  lantern: { category: "village", size: 0.55, radius: 0.2 },
  haystack: { category: "village", size: 1, radius: 0.48 },
  trough: { category: "village", size: 0.9, radius: 0.42 },
  wheelbarrow: { category: "village", size: 0.85, radius: 0.4 },
  shrine: { category: "village", size: 0.9, radius: 0.48 },
  woodpile: { category: "village", size: 1.1, radius: 0.5 },
};
const KINDS: PropKinds = kindsTable;

const MIXES = {
  shore: [
    { kinds: ["reeds"], counts: [3, 5, 5], spread: 2.2 },
    { kinds: ["reeds", "boulder"], counts: [3, 5], spread: 2.0 },
    { kinds: ["pampas-grass", "reeds", "pampas-grass"], counts: [3, 5], spread: 2.0 },
    { kinds: ["cobbles", "reeds", "reeds"], counts: [3], spread: 1.8 },
    { kinds: ["pampas-grass"], counts: [1, 3], spread: 1.2 },
  ],
  forestFloor: [
    { kinds: ["toadstools", "toadstools", "stump"], counts: [3, 5], spread: 1.6 },
    { kinds: ["stump", "toadstools"], counts: [1, 3], spread: 1.2 },
    { kinds: ["toadstools"], counts: [1, 3], spread: 1.0 },
    { kinds: ["fern", "fern", "toadstools"], counts: [3, 5], spread: 1.5 },
    { kinds: ["fern", "stump"], counts: [1, 3], spread: 1.2 },
  ],
  forestEdge: [
    { kinds: ["log", "toadstools", "toadstools"], counts: [3, 5], spread: 1.8 },
    { kinds: ["stump", "log", "toadstools"], counts: [3, 5], spread: 2.0 },
    { kinds: ["stump", "toadstools", "toadstools"], counts: [3, 5], spread: 1.6 },
    { kinds: ["log"], counts: [1], spread: 0.5 },
    { kinds: ["stump", "log", "stump"], counts: [3], spread: 1.9 },
    { kinds: ["fern", "log", "fern"], counts: [3, 5], spread: 1.8 },
    { kinds: ["hollow-stump", "fern", "toadstools"], counts: [3], spread: 1.6 },
    { kinds: ["hydrangea", "fern", "hydrangea"], counts: [3], spread: 1.7 },
    { kinds: ["shrub", "fern", "stump"], counts: [3], spread: 1.8 },
    { kinds: ["log", "shrub", "log"], counts: [3], spread: 1.9 },
  ],
  clearing: [
    { kinds: ["stump", "toadstools"], counts: [1, 3], spread: 1.3 },
    { kinds: ["log", "stump"], counts: [1, 3], spread: 1.6 },
    { kinds: ["log"], counts: [1], spread: 0.5 },
    { kinds: ["shrub", "wildflowers", "wildflowers"], counts: [3, 5], spread: 1.7 },
    { kinds: ["hydrangea", "wildflowers", "shrub"], counts: [3], spread: 1.8 },
    { kinds: ["hollow-stump", "toadstools", "fern"], counts: [1, 3], spread: 1.4 },
  ],
  rocky: [
    { kinds: ["crystals", "boulder", "crystals"], counts: [3, 5], spread: 1.8 },
    { kinds: ["boulder", "boulder", "crystals"], counts: [3], spread: 1.8 },
    { kinds: ["crystals"], counts: [1, 3], spread: 1.0 },
    { kinds: ["rock-spire", "boulder", "crystals"], counts: [3, 5], spread: 1.9 },
    { kinds: ["slab-rocks", "cobbles", "juniper"], counts: [3], spread: 1.9 },
    { kinds: ["juniper", "boulder", "juniper"], counts: [3], spread: 1.8 },
    { kinds: ["rock-spire"], counts: [1], spread: 0.5 },
  ],
  open: [
    { kinds: ["boulder"], counts: [1, 1, 3], spread: 1.6 },
    { kinds: ["boulder", "boulder"], counts: [3], spread: 2.0 },
    { kinds: ["wildflowers", "wildflowers", "tulips"], counts: [3, 5], spread: 1.8 },
    { kinds: ["tulips"], counts: [3, 5], spread: 1.3 },
    { kinds: ["wildflowers"], counts: [1, 3, 5], spread: 1.6 },
    { kinds: ["shrub", "wildflowers"], counts: [1, 3], spread: 1.5 },
    { kinds: ["cobbles", "wildflowers"], counts: [1, 3], spread: 1.4 },
    { kinds: ["slab-rocks", "cobbles"], counts: [1, 3], spread: 1.6 },
    { kinds: ["pampas-grass", "cobbles"], counts: [1, 3], spread: 1.5 },
  ],
};

const on = (k: string) => KINDS[k]!.enabled !== false;

/** On the camera's side of the idol, close enough to the view line to hide it (Starfall's settlement.ts blocksIdolView). */
const blocksIdolView = (cx: number, cy: number): boolean => {
  const along = (cx + cy) / Math.SQRT2;
  const perp = Math.abs(cx - cy) / Math.SQRT2;
  return along > 0 && along < 16 && perp < 3.2;
};

function footprintsOf(f: Fixture): Footprint[] {
  return [
    ...f.cottages.map(([x, y, , door]) => ({ x, y, w: 2, h: 2, door, home: true })),
    ...f.siteFootprints.map(([x, y, w, h, door]) => ({ x, y, w, h, door })),
  ];
}

const villageOptions = (f: Fixture) => ({
  roles: { heart: "shrine", wallAlong: "woodpile", wallFacing: "crates", barrow: "wheelbarrow", fence: "fence", verge: "lantern", junction: "signpost", farm: "haystack", waterside: "trough" },
  hub: { x: 0, y: 0 },
  hubClear: 4,
  keep: [...f.loop, ...f.lanes],
  wild: (t: PlaceTile) => t.ground === "forest",
  occludes: (kind: string, x: number, y: number) => ["signpost", "lantern", "shrine"].includes(kind) && blocksIdolView(x, y),
});

function starfallOptions(f: Fixture): PlaceOptions {
  const meadow = ["wildflowers", "tulips", "shrub"].some(on);
  return {
    reserved: f.reserved,
    hub: { x: 0, y: 0, clear: 6, fadeIn: [8, 15] },
    // Oak trunks: objects.ts jitters each forest tile's trunk (fixed salts, not seeded).
    trunks: { at: (x, y) => (starfallView(f).tile(x, y).ground === "forest" ? { x: x + (hash(x, y, 7102) - 0.5) * 0.25, y: y + (hash(x, y, 7103) - 0.5) * 0.25 } : null), clear: 0.34 },
    village: { footprints: footprintsOf(f), ...villageOptions(f) },
    // Stumps round the lumber camp and the other works, felled logs by the camp and the sawmill: Starfall's own phase.
    afterVillage: (p) => {
      const S = p.salt;
      const stump = KINDS.stump!, log = KINDS.log!;
      const roomFor = (r: number, x: number, y: number, tx: number, ty: number) => {
        for (let gy = ty - 2; gy <= ty + 2; gy++) for (let gx = tx - 2; gx <= tx + 2; gx++) {
          for (const q of p.placedIn(gx, gy)) if (Math.hypot(q.x - x, q.y - y) < r + KINDS[q.kind]!.radius * q.scale) return false;
        }
        return true;
      };
      for (const [kind, cx0, cy0, , , size, overhang] of f.sites) {
        const most = kind === "lumber-camp" ? 4 : 2;
        const out = 1 + Math.round(overhang);
        let n = 0;
        for (let oy = -out; oy < size + out && n < most; oy++) for (let ox = -out; ox < size + out && n < most; ox++) {
          const tx = cx0 + ox, ty = cy0 + oy;
          if (p.isReserved(tx, ty) || !p.inside(tx, ty)) continue;
          const c = p.ctx(tx, ty);
          if (c.blocked || (c.tile.ground !== "forest" && !(c.tile.ground === "grass" && c.woodN > 0))) continue;
          if (hash(tx, ty, S + 77) > 0.6) continue;
          const x = tx + (hash(tx, ty, S + 78) - 0.5) * 0.5, y = ty + (hash(tx, ty, S + 79) - 0.5) * 0.5;
          const scale = stump.size * (0.8 + hash(tx, ty, S + 80) * 0.35);
          if (!roomFor(stump.radius * scale, x, y, tx, ty) || !p.offTrunks(x, y, stump.radius * scale)) continue;
          p.put({ kind: "stump", x, y, tx, ty, yaw: hash(tx, ty, S + 81) * Math.PI * 2, scale, tilt: 0, sink: 0.03 });
          n++;
        }
      }
      for (const [kind, cx0, cy0, z, , size] of f.sites) {
        if (kind !== "lumber-camp" && kind !== "sawmill") continue;
        const mid = (size - 1) / 2;
        let n = 0;
        for (let r = 2; r <= 3 && n < 3; r++) for (let oy = -r + 1; oy <= size - 2 + r && n < 3; oy++) for (let ox = -r + 1; ox <= size - 2 + r && n < 3; ox++) {
          if (Math.max(Math.abs(ox - mid), Math.abs(oy - mid)) < mid + r - 1) continue;
          const tx = cx0 + ox, ty = cy0 + oy;
          if (p.isReserved(tx, ty) || !p.inside(tx, ty)) continue;
          const c = p.ctx(tx, ty);
          if (c.blocked || c.tile.water || c.tile.ground === "stone" || c.tile.level !== z) continue;
          if (hash(tx, ty, S + 82) > 0.55) continue;
          const x = tx + (hash(tx, ty, S + 83) - 0.5) * 0.3, y = ty + (hash(tx, ty, S + 84) - 0.5) * 0.3;
          const scale = log.size * (0.5 + hash(tx, ty, S + 85) * 0.15);
          if (!roomFor(log.radius * scale, x, y, tx, ty) || !p.offTrunks(x, y, log.radius * scale)) continue;
          const yaw = Math.atan2(y - (cy0 + mid), x - (cx0 + mid)) + (hash(tx, ty, S + 86) - 0.5) * 0.4;
          p.put({ kind: "log", x, y, tx, ty, yaw, scale, tilt: 0, sink: 0.03 });
          n++;
        }
      }
    },
    gardens: on("tulips")
      ? {
        band: [0.2, 0.5], spacing: 3, chance: 0.3,
        where: (c) => g(c) === "grass" && c.woodN === 0,
        beds: [...(on("hydrangea") ? [{ kinds: ["hydrangea", "tulips", "tulips"], below: 0.4 }] : []), { kinds: ["tulips", "tulips", "tulips"] }],
      }
      : undefined,
    craters: {
      kind: "star-fragment", debris: "boulder", cell: 15, minHub: 12, spacing: 13, clear: 2.9,
      where: (c) => (g(c) === "grass" || g(c) === "sand") && !c.waterSides.length && !c.cliff && !c.wood2,
    },
    finds: {
      cell: 11, minHub: 11, spacing: 9, max: 4,
      list: [
        { kind: "standing-stone", where: (c) => g(c) === "grass" && !c.wood2 && !c.waterSides.length && c.highest <= c.tile.level, tilt: 0.05, beside: ["cobbles"] },
        { kind: "ruined-pillar", where: (c) => g(c) === "grass" && c.woodN === 0 && c.wood3 >= 2, beside: ["slab-rocks", "cobbles"] },
        { kind: "campfire-ring", where: (c) => g(c) === "grass" && c.woodN === 0 && c.wood3 >= 1 && !c.waterSides.length && c.highest === c.tile.level && c.lowest === c.tile.level },
      ],
    },
    clusters: {
      cell: 4,
      regionCell: 11,
      contexts: [
        { id: "shore", when: (c) => c.waterSides.length > 0 && g(c) !== "stone" },
        { id: "forestEdge", when: (c) => g(c) === "forest" && c.woodN <= 3 },
        { id: "forestFloor", when: (c) => g(c) === "forest" },
        { id: "rocky", when: (c) => g(c) === "stone" || c.rockN >= 2 || (c.cliff && c.rockN >= 1) },
        { id: "forestEdge", when: (c) => c.wood2 >= 1 && c.woodN === 0 },
        { id: "clearing", when: (c) => g(c) === "grass" && c.wood3 >= 1 && c.woodN === 0 },
        { id: "open", when: (c) => g(c) === "grass" || g(c) === "sand" },
      ],
      dressing: {
        shore: { chance: 0.55, mixes: MIXES.shore },
        forestFloor: { chance: 0.08, mixes: MIXES.forestFloor },
        forestEdge: { chance: 1.0, mixes: MIXES.forestEdge },
        clearing: { chance: 0.7, mixes: MIXES.clearing },
        rocky: { chance: 0.45, mixes: MIXES.rocky },
        open: { chance: meadow ? 0.26 : 0.12, mixes: MIXES.open },
      },
    },
  };
}

const load = (seed: number): Fixture => JSON.parse(readFileSync(new URL(`../../../fixtures/starfall-props-seed-${seed}.json`, import.meta.url), "utf8"));
/** As the fixture was written: JSON keeps every double exactly but turns -0 into 0, so round-trip ours the same way. */
const encode = (f: Fixture) => (p: PropInstance) => JSON.parse(JSON.stringify([f.kinds.indexOf(p.kind), p.x, p.y, p.tx, p.ty, p.yaw, p.scale, p.tilt, p.sink]));

for (const seed of [1, 711022, 4242]) {
  test(`dresses Starfall's village exactly (seed ${seed})`, () => {
    const f = load(seed);
    const layout = villageDressing(starfallView(f), footprintsOf(f), KINDS, villageOptions(f));
    assert.deepEqual(layout.props.map(encode(f)), f.expect.village);
  });

  test(`places Starfall's props exactly, in order (seed ${seed})`, () => {
    const f = load(seed);
    const props = placeProps(starfallView(f), KINDS, starfallOptions(f));
    assert.equal(props.length, f.expect.props.length);
    assert.deepEqual(props.map(encode(f)), f.expect.props);
  });
}

// Starfall's own invariants (src/v2/propPlacement.test.ts, villagePlacement.test.ts), on the engine's output.
test("keeps Starfall's rules: clear ground, wet reeds, spacing, trunks, the tile cap, the village", () => {
  const f = load(1);
  const view = starfallView(f);
  const opts = starfallOptions(f);
  const props = placeProps(view, KINDS, opts);
  assert.deepEqual(placeProps(view, KINDS, opts), props, "deterministic");
  const nature = props.filter((p) => (KINDS[p.kind]!.category ?? "nature") !== "village");
  // As Starfall's test measures it: from the cottages (stumps by the works are its own phase's, on purpose).
  const fps = footprintsOf(f).filter((fp) => fp.home);
  const influence = (x: number, y: number) => {
    const d = Math.min(...fps.map((fp) => chebTo(fp, x, y)));
    const t = Math.min(1, Math.max(0, (d - 1) / 5));
    return 1 - t * t * (3 - 2 * t);
  };
  for (const p of nature) {
    const t = view.tile(p.tx, p.ty);
    assert.ok(!t.water && !t.road, `${p.kind} at ${p.tx},${p.ty}`);
    assert.ok(Math.max(Math.abs(p.tx), Math.abs(p.ty)) > 6, "out of the glade");
    assert.ok(influence(p.tx, p.ty) <= 0.5, "thinned in the village");
  }
  for (const p of props.filter((q) => q.kind === "reeds")) {
    assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => view.tile(p.tx + dx!, p.ty + dy!).water), "reeds on a bank");
  }
  const perTile = new Map<string, number>();
  for (let i = 0; i < props.length; i++) {
    const a = props[i]!;
    perTile.set(`${a.tx},${a.ty}`, (perTile.get(`${a.tx},${a.ty}`) ?? 0) + 1);
    for (let j = i + 1; j < props.length; j++) {
      const b = props[j]!;
      if (Math.abs(a.x - b.x) > 3 || Math.abs(a.y - b.y) > 3) continue;
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= KINDS[a.kind]!.radius * a.scale + KINDS[b.kind]!.radius * b.scale - 1e-9, `${a.kind}/${b.kind}`);
    }
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const tr = opts.trunks!.at(a.tx + ox, a.ty + oy);
      if (tr) assert.ok(Math.hypot(tr.x - a.x, tr.y - a.y) > 0.34, `${a.kind} off the trunk`);
    }
  }
  assert.ok(Math.max(...perTile.values()) <= 3);
  assert.equal(props.filter((p) => p.kind === "shrine").length, 1);
});
