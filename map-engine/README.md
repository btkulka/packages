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
| `@btkulka/map-engine` / `/core` | The grid (`Step`, `Side`, `tileKey`, `nearestFirst`, `chebyshev`), `MinHeap` | no |
| `@btkulka/map-engine/paths` | The path network, stairs and bridges, walkways | no |

Planned (see CLAUDE.md): `/place` (ecology placement, the village field), `/fx` (wind sway, light rig, smoke,
motes), `/react` (R3F wrappers), `/audio` (ambience weights).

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

## Tests

`npm test`. `fixtures/starfall-seed-*.json` are Starfall's real starter networks for three seeds, made by
`fixtures/dump-starfall.mts` (run with Starfall's tsx from a temp dir: `tsx dump-starfall.mts <seed> <out.json>`);
the engine must lay them exactly. `purity.test.ts` fails if a renderer-free entry point imports anything outside the
engine.
