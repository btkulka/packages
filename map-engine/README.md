# @btkulka/map-engine

One map engine for Ben's 3D map apps: Starfall's v2 world and Tome's world and battle maps. It decides where things
go and how they move; each app keeps how they look (models, textures, palettes, sky). Pure and seeded: the same map
always gives the same answer, on every client.

```json
"dependencies": { "@btkulka/map-engine": "file:../packages/map-engine" }
```

(Tome sits a folder deeper: `file:../../packages/map-engine`.)

| Entry point | What | three.js |
|---|---|---|
| `@btkulka/map-engine` / `/core` | The grid (`Step`, `Side`, `tileKey`, `nearestFirst`, `chebyshev`), `MinHeap`, seeded `hash`, `valueNoise`, `seedShift`, `smoothstep` | no |
| `@btkulka/map-engine/paths` | The path network, stairs and bridges, walkways | no |
| `@btkulka/map-engine/place` | Ecology prop placement, the village field and village dressing | no |

Planned (see CLAUDE.md): `/fx` (wind sway, light rig, smoke, motes), `/react` (R3F wrappers), `/audio` (ambience
weights).

## Paths

```ts
import { pathNetwork, walkwaysOf, type PathView } from "@btkulka/map-engine/paths";
import { nearestFirst } from "@btkulka/map-engine";

const view: PathView = {
  inside: (x, y) => x >= 0 && y >= 0 && x < grid.width && y < grid.height,
  tile: (x, y) => ({ level: stepAt(x, y), ground: groundName(x, y), water: isWater(x, y), road: isRoad(x, y) }),
};
const net = pathNetwork(view, {
  ends: nearestFirst(settlements, capital), // joined in this order
  blocked: footprintKeys,                   // "x,y" keys no lane crosses
});
net.tiles;    // Map "x,y" → { x, y, kind: "road" | "trail" | "stairs" | "bridge" }
net.segments; // [from, to] pairs to paint
net.stairs;   // { x, y, toX, toY, z }: a flight on (x, y) climbing to (toX, toY)
net.bridges;  // { from, to, water[], zFrom, zTo }
walkwaysOf(net); // extra links, decks and deck heights for walkers
```

Ends are joined one at a time, each by the cheapest route to a root or a lane already laid, so later lanes merge into
earlier ones: a few trunk lanes, not a web of pairs. Without `roots`, the first end that can be joined seeds the
network. A lane steps onto land where `canStep` allows (default `rampStep`: level, or up one level onto a ramp's high
side), climbs one level elsewhere by a flight of stairs on the lower tile, and crosses up to `maxBridge` water tiles in
a straight line by a bridge. `costs` overrides any of `DEFAULT_PATH_COSTS` (Starfall's tuning): `ground` prices the
app's own ground names (unlisted ones cost 1), then `road`, `lane`, `ramp`, `flank`, `stairToll`, `bridgeToll`,
`bridgePerTile`, `maxBridge`. `flank` keys are tiles a lane avoids unless it must (beside a doorway).

## Place

```ts
import { placeProps, nearWater, woodEdge, pastWood, onSlope, onGround, all, any, not, type PlaceView, type PropKinds } from "@btkulka/map-engine/place";

const view: PlaceView = {
  bounds: { x0: 0, y0: 0, x1: grid.width - 1, y1: grid.height - 1 },
  seed: map.seed,
  // Asked a few tiles past the bounds too (neighbourhoods): clamp or answer as the edge.
  tile: (x, y) => ({ level: stepAt(x, y), fine: elevation(x, y), ground: biomeId(x, y), water: isWater(x, y), road: onRoad(x, y) }),
};
const kinds: PropKinds = {   // the app's own kinds; the engine never names a model
  reeds:   { size: 0.8, radius: 0.32, where: all(not(onGround("ocean")), nearWater), bank: true, faceWater: 0.8 },
  log:     { size: 1.7, radius: 0.45, where: any(woodEdge(3), pastWood), alongEdge: true, sink: 0.05 },
  boulder: { size: 1.3, radius: 0.42, where: onSlope(0.5), tilt: 0.25, sinkPerScale: 0.08 },
};
const props = placeProps(view, kinds, {
  wood: (t) => t.ground === "forest" || t.ground === "taiga",   // what counts as woodland / rock
  rock: (t) => t.ground === "mountain",
  reserved: footprintKeys,                                       // "x,y" keys nothing stands on
  clusters: {
    contexts: [{ id: "bank", when: nearWater }, { id: "edge", when: any(woodEdge(3), pastWood) }, { id: "slope", when: onSlope(0.5) }],
    dressing: {
      bank:  { chance: 0.55, mixes: [{ kinds: ["reeds"], counts: [3, 5], spread: 2 }] },
      edge:  { chance: 1, mixes: [{ kinds: ["log"], counts: [1], spread: 0.5 }] },
      slope: { chance: 0.45, mixes: [{ kinds: ["boulder"], counts: [1, 3], spread: 1.6 }] },
    },
  },
});
// → [{ kind, x, y, tx, ty, yaw, scale, tilt, sink }]: continuous tile-space positions (tile (tx, ty) spans tx ± 0.5).
```

Each tile's context (`contextReader`) holds what the rules read: `waterSides`, `wood` / `rock`, `woodN` (of 8
neighbours), `wood2` / `wood3` (within Chebyshev 2 / 3), `rockN`, `cliff` (a dry neighbour a level up or down),
`highest` / `lowest` neighbour level, `slope` (steepest `fine` difference) and `blocked` (water, road, ramp,
`blocked`, `reserved`, the hub's clearing). Rules: `onGround`, `nearWater`, `woodEdge(max)`, `pastWood`,
`rocky(min)`, `brokenGround(min)`, `onSlope(min)`, `flat`, `all` / `any` / `not`, or any `(ctx, at) => boolean`.

Phases, in order (each optional): the village dressing (`village: { footprints, roles }`; nature then gives way
above `thinAbove` influence), the app's own `afterVillage(placer)`, `gardens` (beds on the village's soft edge),
`craters` (a rare landmark with a cleared ring and debris), `finds` (rare things, one per cell, capped, far from
the hub and each other), and `clusters` (one candidate per cell, gated by value noise, eased in from the `hub`,
thinned by villages; the first matching context picks a mix, never the neighbour's; hero / mid / small sizes).
Every prop keeps its personal space, off `trunks`, off a tile's lip where it drops, at most `tileCap` a tile.
`createPlacer` exposes the same state (`fits`, `put`, `ctx`, `placedIn`, `offTrunks`, `keepOut`) for app phases.

The village field (`villageField(footprints, radius = 5)`): within `radius` (Chebyshev) of any footprint, influence 1
at a wall easing to 0 just past it, footprints within 2 × radius grouped into villages. `villageDressing(view,
footprints, kinds, { roles })` dresses each village that has a `home`: a `heart` toward the hub, `wallAlong` /
`wallFacing` / `barrow` against the non-door walls, `fence` runs by yards, `verge` lights on road verges near
doors, `junction` posts at forks, a `farm` corner and a `waterside` piece. `keep`, `wild`, `occludes`, `hub`,
`hubClear` are the app's hooks (Starfall passes its villager's walk, forest, its idol view cone, the idol, 4).

## Tests

`npm test`. `fixtures/starfall-seed-*.json` are Starfall's real starter networks for three seeds, made by
`fixtures/dump-starfall.mts` (run with Starfall's tsx from a temp dir: `tsx dump-starfall.mts <seed> <out.json>`);
the engine must lay them exactly. `fixtures/starfall-props-seed-*.json` (from `fixtures/dump-starfall-props.mts`, run the
same way) are Starfall's real `propsForRegion(40)` and `villageProps` for those seeds with everything they read;
`src/place/starfall.test.ts` holds the Starfall adapter (its kinds, rules, mixes and lumber-camp phase) and must place
them exactly, in order. `purity.test.ts` fails if a renderer-free entry point imports anything outside the
engine.
