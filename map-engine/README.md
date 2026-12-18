# @btkulka/map-engine

One map engine for Ben's 3D map apps: Starfall's v2 world and Tome's world and battle maps. It decides where things
go and how they move; each app keeps how they look (models, textures, palettes, sky). Pure and seeded: the same map
always gives the same answer, on every client.

```json
"dependencies": { "@btkulka/map-engine": "file:../packages/map-engine" }
```

(Tome sits a folder deeper: `file:../../packages/map-engine`.)

A `file:` link resolves `three`, `react` and `@react-three/fiber` from `D:/source/packages/node_modules`, so an app
must dedupe them or it loads second copies: `resolve: { dedupe: ["three"] }` in its Vite config (both apps have it),
plus `"react", "react-dom", "@react-three/fiber"` before using `/react`.

| Entry point | What | three.js |
|---|---|---|
| `@btkulka/map-engine` / `/core` | The grid (`Step`, `Side`, `tileKey`, `nearestFirst`, `chebyshev`), `MinHeap`, `IdHeap`, grid A* (`gridAStar`), seeded randomness (`mulberry32`, `fnv1a`, `seedFrom`, `hash2`, `createRng`, `pick`, `shuffle`, `range`, `int`…), seeded `hash`, `valueNoise`, `seedShift`, `smoothstep`; the wind field (`WIND`, `windGust`, `windFrom`, `nightFactor`); the mote flow field (`valueNoise3`, `flowAngle`, `createMoteField`, `MOTE_PRESETS`) | no |
| `@btkulka/map-engine/paths` | The path network, stairs and bridges, walkways | no |
| `@btkulka/map-engine/place` | Ecology prop placement, the village field and village dressing | no |
| `@btkulka/map-engine/fx` | Wind sway patched into any material (and its shadow), the light rig (glows, ground pools, a fixed pool of real lights), chimney smoke, motes (`createMotes`: fireflies, snow, embers), the character light cap, `chainPatch` | yes (peer `three` ^0.187) |
| `@btkulka/map-engine/react` | `useSway`, `useFxClock`, `<LightRig>`, `<Smoke>`, `<Motes>` over `fx` for @react-three/fiber | yes (optional peers `react` ≥ 18, `@react-three/fiber` ≥ 8) |
| `@btkulka/map-engine/audio` | Ambience: survey the land near the focus and mix bed levels by land and night (`createAmbienceMix`, `surveyLand`, `ambienceTargets`, `STARFALL_BEDS`); playback stays in the app | no |

`core` also holds the wind: `WIND` / `windPhase` (Starfall's 2D ripple), `windGust(x, z, t)` (0 calm … 1 full gust,
the field the sway shader reads, from the same `GUST` constants), `windSwing`, `windAt` (into a reused sample),
`windFrom(dx, dy)`, and `nightFactor(dayPhase)` (Starfall's dawn and dusk).


## Randomness and A* (`core`)

Renderer-free, from `@btkulka/map-engine/core` (or the root). Every value is bit-identical to the copies the apps had: `src/core/rng.test.ts` and `src/core/astar.test.ts` paste those copies in and compare.

**Randomness** (`src/core/rng.ts`):

| Signature | What |
|---|---|
| `mulberry32(seed: number): () => number` | [0, 1). The same sequence as every copy in Starfall and Tome. Also still exported through `flow.ts`. |
| `fnv1a(s: string): number` | 32-bit FNV-1a over UTF-16 code units, unsigned (Starfall's). |
| `seedFrom(...parts: (string \| number)[]): number` | `fnv1a(parts.join("\|"))`, so `seedFrom(charId, slot)` hashes the same string as Starfall's `idJitter`. |
| `hash2(x, y, seed): number` | Tome's stateless per-tile hash to [0, 1). |
| `randomSeed(): number` | Tome's fresh seed from Math.random, for a new map only. |
| `range(rand, lo, hi)`, `int(rand, lo, hi)` (both ends), `expRange(rand, lo, hi)`, `gauss(rand)`, `chance(rand, p)` | Draws from any `Rand` (`() => number`). |
| `pick(rand, list)`, `pickWeighted(rand, list, weight)`, `shuffle(rand, list)` | `pick` is `list[floor(rand() · length)]`. `shuffle` is Fisher–Yates on a copy. |
| `createRng(seed: number \| string): Rng` | `{ next, range, int, expRange, gauss, chance, pick, shuffle }` bound to one generator. Starfall synth's `makeRng`, draw for draw. A string seed goes through `seedFrom`. |

**A\*** (`src/core/astar.ts`): `gridAStar(opts): { path: Step[]; cost; expanded } | null`. The path runs from the start to the arrival tile. It returns null when nothing in reach arrives.

| Option | Default | |
|---|---|---|
| `start`, `goal` | | `Step`s |
| `cost(fx, fy, tx, ty, diagonal)` | | one step's cost; non-finite means blocked. The start tile is never checked |
| `neighbors` | 8 | 4 or 8, in `NEIGHBORS_8` order |
| `corners` | `"one-open"` | `"allow"` (any diagonal), `"one-open"` (not between two blocked tiles), `"both-open"` (no corner cutting) |
| `heuristic` | octile (8), manhattan (4) | `"octile"`, `"chebyshev"`, `"manhattan"` (times `minStepCost`), or `(x, y, goal) => number` |
| `minStepCost` | 1 | keeps the heuristic admissible |
| `bounds` | unbounded | inclusive `{ minX, minY, maxX, maxY }`; start or goal outside it gives null |
| `windowPad` | none | search only the start/goal box padded by this many tiles |
| `arriveRadius` | 0 | Chebyshev distance from the goal that counts as arrived |
| `maxExpanded` | Infinity | gives up with null past this |
| `ties` | `"heap"` | `"fifo"`: an equal f pops the earlier push first |
| `reopen` | false | true: a cheaper route reopens an expanded tile |

Also: `octile(ax, ay, bx, by)`, and `IdHeap`, which is Tome's integer-id min-heap with the same sift order (`pop()` gives undefined when empty).

Moving the apps over (phase 2):

| App file | Becomes | Differences |
|---|---|---|
| Starfall `src/render/Stillfall.ts`, `Skybox.ts`, `src/ui/overlay/sceneAmbience.ts`: local `mulberry32` | `import { mulberry32 } from "@btkulka/map-engine/core"` | none |
| Starfall `tools/gen-tiles.mjs`, `gen-scatter.mjs`: local `mulberry32` | same import (needs the built `dist`) | none |
| Starfall `tools/ambient/synth.mjs` `makeRng(seed)` | `createRng(seed)` | same draws; the bound object also has `chance` and `shuffle` |
| Starfall `src/data/promptBuilder.ts`, `emotiveSymbols.ts`: local `fnv1a` | `fnv1a` (or `seedFrom(a, b)` for `` `${a}\|${b}` ``) | none |
| Starfall `src/world/pathfind.ts` `findPath(start, goal, walk, o)` | `gridAStar({ start, goal, cost: (_x, _y, tx, ty) => walk(tx, ty) ? 1 : Infinity, corners: "allow", heuristic: "chebyshev", ties: "fifo", reopen: true, windowPad: o.windowPad ?? 16, maxExpanded: o.maxExpanded ?? 4096, arriveRadius: o.arriveRadius ?? 0 })?.path.slice(1) ?? null` | identical paths (400 random worlds); keep `findPath` as that one-line wrapper |
| Tome `src/features/maps/gen/prng.ts` | `mulberry32`, `hash2`, `randomSeed` | none; the file can re-export them |
| Tome `gen/heap.ts` `MinHeap` | `IdHeap` | the name only |
| Tome `gen/pathfind.ts` `aStar({ width, height, start: [x, y], goal, stepCost(from, to, diag), minStepCost, diagonals })` | `gridAStar({ start: { x, y }, goal, bounds: { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1 }, neighbors: diagonals === false ? 4 : 8, heuristic: "octile", minStepCost, cost: (fx, fy, tx, ty, d) => stepCost(fy * width + fx, ty * width + tx, d) })` | identical paths and costs (500 random grids). Paths are `Step`s rather than `[x, y]`, so map them back or keep `aStar` as a wrapper. `NEIGHBORS_8` is `readonly`. `edgeKey` / `collectEdges` stay in Tome |
| Tome `names.ts` `pick(list, rand)` | `pick(rand, list)` | the argument order |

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

## Fx

three.js effects; `three` is a peer. Nothing here draws art: models, textures and palettes stay in the app, and every
look-setting has Starfall's value as its default.

**Sway.** `swayMaterial(material, strength, band?)` patches any material's vertex shader (toon, standard, lambert,
phong, basic) so it leans downwind and swings as gusts cross the map, more the higher a vertex stands on its model
(`band`: where on the normalised model, base 0 top ≈ 1, it fades in and reaches full; default `[0.08, 0.9]`).
`strength` is the lean at the top in the model's own units (an instance's scale multiplies it). `swayDepth(strength,
band?)` is a `MeshDepthMaterial` with the same motion for `mesh.customDepthMaterial`, so shadows sway too. Every patch
goes in through `chainPatch`: it runs after the material's existing `onBeforeCompile` and keys the program
`<previous key>|fx-sway`, so an app's own patch (Tome's cloud shade, its prop patterns) keeps working. Set your own
`onBeforeCompile` / `customProgramCacheKey` first, then sway (assigning `onBeforeCompile` later replaces the chain).
A second call updates strength and band; the returned handle's `strength.value` / `band.value` can change any time and
`undo()` takes the patch out. All swayed materials share one `Fx`'s uniforms (`FX` by default, or `createFx({ wind
})`): tick it once a frame with `updateFx(dt)` / `fx.update(dt)`, or `fx.setTime(seconds)`; `fx.setWind`,
`fx.setSwayScale(0)` for still air. Nothing is allocated per frame. `capDirectLight(material, knee = 0.85)` /
`capDirectLights(root)` cap the direct light a character takes so a lamp beside it can't bleach it white.

**Light rig.** `createLightRig({ scene, sources, realLights = 6, shadowLights = 0, range = 5, ... })` gives every
`LightSource` (`{ pos, color, radius, intensity?, kind?, ground?, glow?, range?, shadow? }`) an additive glow (one
`Points`) and a pool of light on the ground (one `InstancedMesh`), and hands a fixed pool of PointLights to the sources
nearest the focus each `update(focus, night, timeSeconds?)` (ties by index, so every client agrees). The PointLights are
made once; `setSources` swaps sources without touching them, so materials never recompile. `kind` picks a level
function (`DEFAULT_LEVELS`: `flame` flickers and is off by day, `window` a steadier flame, `crystal` pulses and glows
faintly all day, `eye`); pass `levels` for your own. Gains (`poolGain` 0.13, `glowGain` 0.55, `lightGain` 0.26),
`groundAt(x, z)` for pools without a `ground`, `texture`, `shadowReach`, `decay` are options. `rig.lights`,
`rig.glows`, `rig.pools`, `rig.counts`, `rig.dispose()`.

**Smoke.** `createSmoke(scene, emitters, { wind, puffs, life, rise, drift, dayColor, nightColor, texture, camera })`
→ one `InstancedMesh` of camera-facing puff cards per call (emitters × puffs instances, fixed), drifting with the wind,
darkening with `night`: `update(dt, night, camera?)`, `dispose()`. Without a DOM (tests, workers) the puff is drawn into a
`DataTexture`; pass `texture` for your own.

Starfall (plain three):

```ts
import { swayMaterial, swayDepth, updateFx, createLightRig, createSmoke } from "@btkulka/map-engine/fx";
import { nightFactor } from "@btkulka/map-engine";

swayMaterial(oakCrown.material, 0.12);
oakCrown.customDepthMaterial = swayDepth(0.12);
const rig = createLightRig({ scene, sources: lamps, shadowLights: 2 }); // lamps: { pos, color, radius, intensity, kind }
const smoke = createSmoke(scene, chimneyTops);
renderer.setAnimationLoop(() => {
  const n = nightFactor(dayPhase);
  updateFx(dt);
  rig.update(controls.target, n, clock.elapsedTime);
  smoke?.update(dt, n, camera);
});
```

## React

Thin @react-three/fiber wrappers (both optional peers): each makes its fx object, ticks it in `useFrame` and disposes
it on unmount. `useSway(material, strength, band?, fx?)` (also keeps the wind clock on the frame's elapsed time;
`useFxClock(fx?)` alone does just that), `<LightRig sources focus? night ...rigOptions />` (focus defaults to the
controls' target, else the camera; `night` may be a number or a getter read every frame; the rig is rebuilt only when
`realLights` / `shadowLights` change), `<Smoke emitters night visible? ...smokeOptions />` (faces `state.camera`).

Tome (R3F):

```tsx
import { useSway, LightRig, Smoke } from "@btkulka/map-engine/react";

useSway(treeMaterial, 0.08, [0.15, 0.9]);
<LightRig sources={settlementLights} night={() => propUniforms.uNightGlow.value} realLights={4} />
<Smoke emitters={chimneys} night={() => propUniforms.uNightGlow.value} />
```

## Motes

`createMoteField(opts)` (core) is Starfall's Stillfall: a seeded population on a layered value-noise flow field,
force small and inertia large so motes coast, in typed-array columns with no per-frame allocation. `mode: "screen"`
reproduces Stillfall exactly; `mode: "world"` (default) lays the field on the ground plane round a moving centre.
`createMotes(scene, { kind, seed, count, radius, height, dayKeep, groundAt, mask, … })` (fx) draws it as one
`THREE.Points` (additive for fireflies and embers); `update(dt, focus, night)`. In R3F:

```tsx
<Motes kind="fireflies" seed={seed} dayKeep={0} focus={() => controls.target} night={() => night}
  groundAt={groundHeight} mask={(x, z) => (isWood(x, z) ? 1 : 0)} />
```

## Audio

```ts
const mix = createAmbienceMix({ terrainAt, heightAt, villageAt }, { classify: (g) => (wood(g) ? "forest" : water(g) ? "water" : "open") });
mix.update(dt, focusTileX, focusTileY, night, cameraDistance);   // each frame
mix.levels.forest_day; // eased gains per bed (forest_day, forest_night, water, wind, village, night); mix.targets raw
```

Beds are a table (`STARFALL_BEDS` by default: `{ max, weight(ctx) }`); pass your own to rename or retune. The land is
surveyed every 0.5 s; `levels` ease with a 0.8 s time constant. The app owns the sound files and playback.

## Tests

`npm test`. `fixtures/starfall-seed-*.json` are Starfall's real starter networks for three seeds, made by
`fixtures/dump-starfall.mts` (run with Starfall's tsx from a temp dir: `tsx dump-starfall.mts <seed> <out.json>`);
the engine must lay them exactly. `fixtures/starfall-props-seed-*.json` (from `fixtures/dump-starfall-props.mts`, run the
same way) are Starfall's real `propsForRegion(40)` and `villageProps` for those seeds with everything they read;
`src/place/starfall.test.ts` holds the Starfall adapter (its kinds, rules, mixes and lumber-camp phase) and must place
them exactly, in order. `fixtures/starfall-fx-seed-1.json` (from `fixtures/dump-starfall-fx.mts`, same way; it stubs the
DOM) holds Starfall's `windPhase` samples, the shaders its `swayMaterial` / `swayDepth` / `capCharacterLight` produce,
five frames of `placeSmoke` and five of `buildLights` (lanterns, crystals, the eye); `src/fx/fx.test.ts` must match
them (shaders exactly, buffers to float precision) and runs every patch on fake shaders from three's `ShaderLib`
(no WebGL). `purity.test.ts` fails if a renderer-free entry point imports anything outside the
engine. `src/core/rng.test.ts` and `src/core/astar.test.ts` hold verbatim copies of Starfall's and Tome's `mulberry32`, `makeRng`, `fnv1a`, `hash2`, `MinHeap`, `aStar` and `findPath`, and require the engine to match them draw for draw and path for path (ties included) on hundreds of seeded random grids.
