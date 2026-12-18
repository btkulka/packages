# map-engine

One map engine for Ben's 3D map apps (`@btkulka/map-engine`): Starfall's v2 world (`D:/source/games/starfall/src/v2`)
and Tome's world and battle maps (`D:/source/games/dnd/notion-tome-adventures/src/features/maps`). It decides where
things go and how they move; each app keeps how they look.

**Status (Dec 16 2026): all six waves built.** The engine has `core`, `paths`, `place`, `fx`, `react`, `audio`;
Tome uses paths, place, fx and motes/audio; Starfall's v2 runs on shims over it. What's left is Ben looking at both.
README.md is the reference for what exists.

## Brief

Ben, Dec 16 2026, from a Benhäus panel chat: "using starfall as inspiration, are there systems we can modularize
from that repo to create better maps in Tome?", then "could we combine these packages into one engine? (that may
make use of multiple subpackages, but ideally a single map engine would be great)".

What led here: Tome already has rivers, cloud shadows, mist, bloom, a colour grade, fog of war, names and battle
lights, so those stay Tome's. What Starfall has that Tome lacks:

| Starfall source | What it does | Tome today |
|---|---|---|
| `v2/pathNetwork.ts` (462) | Lanes joined nearest-the-centre first, later lanes merging into earlier ones (a few trunk lanes, not spaghetti); stairs where a lane climbs one level, bridges over 1–4 water tiles | `terrain/roads.ts`: per-tile direction masks, no stairs, bridges only as a road-over-water channel |
| `v2/pathMask.ts` (66) | Paints the network into a mask the ground shader reads (lane / cobble), cobbled near homes | none |
| `v2/pathPieces.ts` (151) | Fits stair and bridge models to the tiles, measuring which end is high | none |
| `v2/propPlacement.ts` (706) | Ecology rules: reeds on banks facing water, logs along forest edges, boulders on slopes, crystals on broken ground, landmark spacing | `render/props.ts`: biome + seeded hash |
| `v2/villagePlacement.ts` (455) | The village field (Chebyshev radius around footprints), village dressing, thinning nature props inside it | none |
| `v2/fx.ts` (214) | Wind gusts travelling across the map, swaying crowns and reeds in the toon shaders (no draw calls), shadows sway too | sway only in `render/GroundDetail.tsx` tufts |
| `v2/lighting.ts` (393) | Many lights cheaply: glow sprites (one Points) + ground light pools (one InstancedMesh) for all, a fixed pool of real PointLights for the nearest | `render/BattleLights.tsx`: the fixed-pool idea, battle maps only, no glows or pools |
| `v2/smoke.ts` (146) | Chimney smoke, one InstancedMesh of cards, drifting with the wind | none |
| `render/Stillfall.ts` (382) | Motes (fireflies / snow / embers) on a noise flow field. Phaser today: needs a three port | none |
| `v2/ambience.ts` (97) | Ambient beds crossfaded by the land near the camera and the time of day | Tome has a sound engine (`features/sound`), no land-driven ambience |

Not taken: Starfall's bloom, grade, Fogbank and sky (Tome's are as good or better), and anything Phaser-only.

## Shape

One package, one version, entry points by concern. Pure code first: only `fx` and `react` touch three.js.

```
map-engine/
  src/core/     grid helpers (Step, Side, tileKey, nearestFirst), MinHeap; later: seeded hash + value noise,
                the wind field (bring them with the wave that first needs them)            (no three)
  src/paths/    path network, stairs and bridges, walkways                              (no three)
  src/place/    ecology placement rules, village field + dressing                       (no three)
  src/fx/       sway, cloud-shade hook, light rig, smoke, motes, path-mask texture       (three, peer)
  src/react/    thin R3F components over fx for Tome                                    (three + react + r3f, peers, optional)
  src/audio/    ambience mix: weights from the land near a point (pure); playback stays in the app
```

`package.json` `exports`: `.` (re-exports core), `./core`, `./paths` today; add `./place`, `./fx`, `./react`,
`./audio` with the wave that builds each (no empty entry points), and add the new pure ones to `src/purity.test.ts`.
Peer dependencies `three` (both apps are on ^0.187.0), `react`, `@react-three/fiber`, the last two
`peerDependenciesMeta.optional`. Build like the other packages (`tsc` ESM + CJS, `../scripts/cjs-marker.mjs`,
`node --test` over `dist`); ESM + CJS for each entry point.

## The map model (`core`)

As built in wave 1 there is no single `MapView`: each part takes the smallest view it needs (`paths` takes a
`PathView`: `inside(x, y)` and `tile(x, y) → { level, ground, water, ramp?, road? }`, ground in the app's own words,
priced by a cost table). The sketch below is where `place` should converge with it; keep views small rather than
growing one big tile type.

The one thing both apps must agree on. Each app writes an adapter from its own data; the engine never reads
either app's storage.

```ts
interface MapView {
  /** Tiles the engine may visit: Starfall's world is unbounded, so it hands a region; Tome its grid size. */
  bounds: { x0: number; y0: number; x1: number; y1: number };
  /** World units per tile (Starfall 1; Tome overworld its tile size, battle maps one 5 ft cell). */
  tileSize: number;
  /** World units per height level (Starfall LEVEL; Tome its step height, 2.5 ft on battle maps). */
  levelHeight: number;
  tile(x: number, y: number): MapTile;
  /** Deterministic per-map seed; every placement hashes (seed, x, y, salt). */
  seed: number;
}

interface MapTile {
  level: number;               // whole height step
  fine?: number;               // finer elevation for placing on rolling ground (Tome's elevation)
  ground: Ground;              // engine vocabulary, below
  water: boolean;
  ramp?: Dir4;                 // the side a ramp rises toward (Starfall); Tome: derived from fine elevation
  road?: boolean;              // an existing road the lanes may follow cheaply
  blocked?: boolean;           // footprints, plinths, walls: no lane, no prop
}

type Ground = 'grass' | 'forest' | 'dirt' | 'sand' | 'stone' | 'snow' | 'swamp' | 'cliff' | 'paved';
```

Settled in wave 1: ground stays in the app's vocabulary (a cost table keyed by its names), not an engine enum;
ramps are `ramp?: Side` (the side it rises toward) and `canStep` is a hook; ends are `Step[]` joined in the order
given, with `nearestFirst(points, hub)` for the usual order, and no roots means the first end seeds the network.
Still open for Tome (wave 2): its slopes from fine elevation, via `canStep`, or as ramps in its adapter.

Original questions:
- Tome's ~dozen biomes map onto `Ground` plus a `climate` tag, or the engine takes a biome-to-rules table?
  Leaning: the app passes a rules table keyed by its own biome ids, with `Ground` as a fallback.
- Ramps: Starfall has explicit ramp tiles; Tome has slopes from fine elevation (`terrain/slopes.ts`). The
  `canStep(a, b)` the path network uses should be an adapter hook, with a default from `level` + `ramp`.
- Joins: Starfall joins cottage doors and production fronts to the idol; Tome joins settlement pins along its
  roads. `pathNetwork` takes `ends: Step[]`, an optional `hub`, and a cost table, not Starfall's types.

## What changes in each source file

- `pathNetwork.ts`: `genTile` / `isRoad` / `Cottage` / `ProductionSite` imports become `MapView` + `ends`;
  `COST`, tolls, `MAX_BRIDGE` become options with Starfall's numbers as defaults. `outingsOf`, `starterPaths`
  and `frontTile` stay in Starfall (they are its game).
- `propPlacement.ts` / `villagePlacement.ts`: the rules engine moves (ecology tests, spacing, village field,
  thinning); `PROPS` (Starfall's prop kinds) becomes an app-supplied table of `{ kind, where: rule[], spacing,
  cluster }`. `blocksIdolView` and `villagerLoop` stay in Starfall, passed in as optional exclusion hooks.
- `fx.ts`: `WIND` from `world/wind.ts` moves to `core` (a pure gust field); the shader patch takes the wind and
  a time uniform. Must chain with Tome's existing `CLOUD_SHADE_GLSL` patch on the same materials.
- `lighting.ts`: takes `LightSource[]` (`{ pos, color, radius, kind }`) instead of reading props and cottages.
- `smoke.ts`: already nearly generic (chimney positions in).
- `Stillfall.ts`: the flow-field maths is pure; the Phaser layer is rewritten as an InstancedMesh.

## Waves

One wave per chat. Each ends with tests green in the package and the adopting app verified by looking.

| Wave | Work | Done when |
|---|---|---|
| 0 | Scaffold: package.json, tsconfigs, exports map, empty entry points, README. Add to `packages/package.json` workspaces if it lists them | `npm test` passes on empty entries; Starfall and Tome can `import` it |
| 1 | `core` + `paths`: map model, hash/noise, wind field; port `pathNetwork` with its tests (`pathNetwork.test.ts`), generalised. Write both adapters as test fixtures first | Starfall's path tests pass through a Starfall-shaped `MapView` with identical output (snapshot the network for 3 seeds before the port) |
| 2 | Tome adopts `paths` on the overworld: lanes between settlement pins along roads, `pathMask` in its ground shader, stair and bridge models from its own kit (`tome-models` skill) | Ben looks at a generated region and it reads as a few trunk roads with bridges |
| 3 | `place`: rules engine + village field; port the tests | Starfall props identical for 3 seeds; Tome's `render/props.ts` uses the rules for reeds, edges, slopes |
| 4 | `fx`: sway, light rig, smoke; `react` wrappers | Tome overworld settlements glow at night, trees sway; Starfall unchanged by eye |
| 5 | Motes (Stillfall port) and `audio` ambience weights | fireflies over Tome forests at night; ambience follows the camera |
| 6 | Starfall switches its own `v2` files to shims over the package (as it did for blender-kit) | `starfall verify` green; the v2 world looks the same |

## Rules for whoever builds this

- **Starfall's tree is shared and dirty** (~195 changed files, other sessions live). Read from it; never edit,
  stash or stage there until wave 6, and then follow `D:/source/games/starfall/CLAUDE.md` (never `git stash`, never
  bare `npx vitest run`, `git add <paths>` only). For a clean copy of a file use `git show HEAD:<path>`.
- **Tome's machine rules hold** (`D:/source/games/dnd/notion-tome-adventures/CLAUDE.md`): one heavy job at a time,
  look in Ben's real Chrome, no headless WebGL without asking.
- **Determinism is the contract.** Same `MapView` + seed, same output on every client (Tome renders on several).
  No `Math.random`, no iteration over unordered sets where order matters.
- **Pure entry points never import three.** A test in wave 0 asserts it (scan `dist/esm/{core,paths,place,audio}`).
- **No art in the package.** Models, textures, palettes and prop kinds come from the app.
- Commit in `D:/source/packages` (its own repo), small, one concern; never push unless Ben asks.

## Where the build stands

| Wave | State |
|---|---|
| 0 Scaffold | done Dec 16 2026: package.json (exports `.`, `./core`, `./paths`), tsconfigs, README, purity test |
| 1 core + paths | done Dec 16 2026: `pathNetwork` + `walkwaysOf` ported and generalised; identical to Starfall on 3 seeds (fixtures/), 12 tests. Starfall-only parts stay in Starfall: `outingsOf`, `frontTile`, `starterPaths`, and building the blocked / flank / roots sets from cottages, sites and the idol (fixtures/dump-starfall.mts shows that adapter, for wave 6) |
| 2 Tome adopts paths | done Dec 16 2026 (Tome 8d94001): gen/roadNetwork.ts adapter (biome costs, ocean/shallows blocked, bridges ≤ 3 tiles with a dearer toll, hub = city › castle › town), terrain/roadSteps.ts canStep (one step walks if fine elevation rises ≤ 0.75 step, else stairs), stone treads + lake decks in render/channels.ts + geometry.ts. New regions only: roads are stored per map as 'path' objects. No pathMask: Tome's road ribbons already carve the ground. Awaiting Ben's look |
| 3 place | package half done Dec 16 2026 (318fc02): `/place` (placeProps phases, rules, contextReader, villageField, villageDressing by roles) + core hash/valueNoise/seedShift/smoothstep; identical to Starfall's propsForRegion(40) + villageProps on 3 seeds, in order (fixtures/starfall-props-*); Starfall adapter ready in src/place/starfall.test.ts. Tome half done (Tome 32d235e): render/ecology.ts adapter (fine = drawn ground level from surface.ts; wood forest/taiga/jungle, rock mountain), kinds reeds / log (snag stand-in) / boulder / mossrock / icerock / scree merged into props.ts, engine run over the whole map and clipped per chunk so chunks match; tilt/sink not drawn yet. Models worth making: fallen log + stump, scree spread. Awaiting Ben's look |
| 4 fx + react | package half done Dec 16 2026 (fa7d065): core wind (`WIND`, `windGust`, `windFrom`, `nightFactor`); `/fx` swayMaterial/swayDepth (chainable patches, shared uniforms), createLightRig (glows + pools + fixed PointLight pool; update(focus, night, t)), createSmoke, capDirectLight, chainPatch; `/react` useSway, useFxClock, `<LightRig>`, `<Smoke>`. Parity with Starfall on shader text, wind, 5 frames of lights and smoke; 48 tests. Root package-lock.json not committed (mixed with other sessions' changes). Starfall's cloud shadows stay in Starfall. Tome half done (Tome 8fdeb25): render/treeSway.ts (tall / short / reeds groups, own swayed copies of the prop material + swayDepth), render/fxSources.ts + OverworldFx.tsx (fx directly, not /react: halos + pools per building, lamp glows, camp flames, crystal landmarks, 4 real lights on High / 0 on Standard, fogged ground hidden), chimney smoke from chimneys.json (real chimney tops from the GLBs, capped per settlement), vite resolve.dedupe three. Awaiting Ben's look |
| 5 motes + audio | package half done Dec 16 2026: core flow field + createMoteField (exact Stillfall parity, 2 seeds × 3 weathers), fx createMotes, react `<Motes>`, `/audio` createAmbienceMix (exact parity with Starfall's ambience gains); 75 tests. Tome half done (Tome 2d5c865): fireflies over woods at night and snow over snow/mountain in OverworldFx (fog-masked, fewer on Standard; no embers: no volcanic biome), MapAmbience + sound/ambientBeds.ts (local unsynced Web Audio bus, six beds from Starfall's ElevenLabs files, quieter under the jukebox, Graphics → Ambience toggle). Awaiting Ben's look and listen |
| 6 Starfall switches | done Dec 16 2026 (Starfall 04aaf0b..5040b72 + vite dedupe): pathNetwork, propPlacement, villagePlacement, fx, lighting, smoke, charLight and world/wind are shims over the engine (≈2,450 → ≈1,230 lines); re-running the dump scripts on the shims gives identical output on all 3 seeds; v2 + world tests 234/234; verify adds no new failures of its own (3 unpinned, pre-existing: vocabulary-coverage rgba literals, trash maxAge timing, a snapshot hook timeout). Program keys pinned before chaining (`pinProgramKey`), so two copies of three can't collide. Stillfall (2D, Phaser) and ambience.ts not switched: they could run on createMoteField / createAmbienceMix with identical output. Awaiting Ben's look in v2.html |
