# @btkulka/blender-kit

Blender, headless, for Ben's apps: find the Blender to use, run a Python script in it and read back what it made,
and a set of bundled operations for Meshy models (look sheets, web copies, isometric sprite renders, spinning parts,
hand tools), plus merging Meshy's animation GLBs into a rigged GLB without Blender at all. Node-only, ESM and
CommonJS. The `blender-kit` CLI does each from a terminal.

Built Dec 15 2026 out of Starfall's `tools/model-sprite` scripts and toejam's `tools/mesh_sheet.py` (Ben: "let's
honestly just package out a blender adapter that can be used here instead").

```json
"dependencies": { "@btkulka/blender-kit": "file:../packages/blender-kit" }
```

## Finding Blender

`findBlender()` / `blender-kit find`:

1. An env variable, first set wins: `BLENDER_PATH`, `BLENDER`, `TOEJAM_BLENDER` (toejam's own). One pointing at
   nothing, or at an install that can't start, is an error rather than a silent fallback.
2. The newest working install found under `D:/tools/blender*/…`, `C:/Program Files/Blender Foundation/*`,
   `C:/tools/blender*`, `D:/blender`, `C:/blender` (Windows), `/Applications/Blender.app` (Mac), `/usr/bin` and
   friends (Linux). The version is the install's `N.N` folder (`5.2`), so nothing is spawned to find it.
3. `blender` on PATH.

An install with no `blender.crt` folder next to `blender.exe` is skipped on Windows: it doesn't start. That is
`D:/blender` (4.1) on Ben's PC, the one `.blend` files open with. `blender-kit find --all` lists everything found,
with why each was skipped. `listBlenders()`, `checkInstall()` and `installVersion()` take an injected file system
(`FindDeps`) for tests.

## Running a script

```ts
import { runBlender } from "@btkulka/blender-kit";
const r = await runBlender("my_script.py", ["in.glb", "--size", "512"], { timeoutMs: 600_000, onLine: console.log });
r.result; // the last BLENDER_KIT_RESULT line's JSON
```

Blender runs as `blender -b --factory-startup -noaudio --python-exit-code 1 --python <script> -- <args>`
(`blenderArgs()`; `factoryStartup: false` / `noAudio: false` drop those two). A script reports what it made by
printing one line: `BLENDER_KIT_RESULT ` then JSON (`parseResults()` reads every such line; `result` is the last).
A non-zero exit, a timeout (default 15 min) or an aborted `signal` throws `BlenderError` with the run (code,
stdout, stderr, results) and the output's last 30 lines in the message; `allowFailure: true` resolves instead.
`onLine` gets every output line as it comes.

`blender-kit run <script.py> [-- args]` does the same from a terminal, printing Blender's output and exiting with
its code.

## Bundled operations

Each is a Python script in `py/`, embedded into the build (`scripts/embed-py.mjs` → `src/py.generated.ts`) and
written to `%TEMP%/blender-kit/<name>-<hash>.py` when first used. Their flags are the scripts' own; the CLI passes
them through as given. Every one prints a `BLENDER_KIT_RESULT` line.

### `sheet` — a look sheet

```
blender-kit sheet <mesh.glb|mesh.obj> <out.jpg> [--size 480]
```

Six views rendered in Workbench, orthographic: three-quarter, front, side, top (with the mesh's vertex colours, or
its base-colour texture when it has one), and front and side silhouettes, into `<out dir>/<model>_views/` with a
`<model>.manifest.json`; then laid out four to a row under a title line (name, triangles, size, files, warnings)
into one JPEG. Prints `<model>: N tris, W x H x D (wide, tall, deep), vertex colours …, textured …` and the path,
exactly as toejam's `mesh_sheet.py` did (same views, same pixels). The compositing runs in system Python with
Pillow (`python`, or env `PYTHON`); if that fails the views are still on disk and the error says where.
API: `sheet(mesh, out, { size, python })` → `{ manifest, out, views, summary }`.

### `web-copy` — a lighter copy

```
blender-kit web-copy <in.glb> <out.glb> --tris N [--depth K] [--tex 1024] [--rebake 1] [--draco 1]
```

Decimate (collapse, keeps UVs) to about N triangles, optionally stretch front-to-back (`--depth`: for flat Meshy
results drawn front-on), shrink textures to `--tex`, centre on the origin with the base at 0, scale so the
footprint's widest side is 1 unit, export GLB (Draco only with `--draco 1`). `--rebake 1`: weld Meshy's UV-seam
splits, decimate, Smart-UV-unwrap the light mesh and bake the full model's colour onto it (Cycles, Diffuse colour,
selected-to-active): clean where a plain decimation cracks along the atlas's islands; a minute or two. Prints
`WEBMODEL <out> tris <in> -> <out> size <vector>`. API: `webCopy(in, out, { tris, depth, tex, rebake, draco })`.

### `render-iso` — an isometric sprite

```
blender-kit render-iso <model.glb> <out_dir> [--yaw DEG] [--size PX] [--depth K] [--elev 30] [--azim 45]
```

Orthographic camera `--elev` degrees down, `--azim` round (30/45 is a 2:1 isometric: Starfall's TW 128 × TH 64),
a sun from the upper left, EEVEE. Writes `<name>__flat.png` (the texture, evenly lit) and `<name>__toon.png` (the
texture times a two-step cel ramp: cool shadow 0.62/0.60/0.72, warm light 1.0/0.98/0.94), RGBA on transparent, and
`<name>.json`: `anchor` (the pixel over the model's base centre), `base_side_units`, `base_diagonal_px` (the base,
the bottom 15% of the model so overhangs don't count, along the iso diagonal), for the app to crop and scale to its
tiles. `<name>` drops `-textured`. `--yaw` turns the model first.

### `split-spin` — a turning part as its own node

```
blender-kit split-spin <in.glb> <out.glb> --axis x|z --centre cx,cy,cz --radius R [--span a,b] [--minz z] [--miny y]
                       [--maxdepth d] [--reach R --hub h] [--small n]
```

A separation, not remodelling: the loose pieces lying wholly inside a disc of `--radius` round the axle (glTF
coordinates: x right, y up, z front) move into an object named `spin`, origin on the axle; the rest stays `body`.
`--span` limits the extent along the axle, `--minz`/`--miny` keep pieces in front of / above a plane,
`--maxdepth` drops pieces thicker than that across the part's plane, `--reach R` keeps only pieces reaching R from
the axle or within `--hub` of it (pieces under `--small` vertices skip that test). Prints what moved. Starfall's
windmill and sawmill numbers are in its `docs/v2-engine.md`.

### `tool-web` — a hand tool laid out for a grip

```
blender-kit tool-web <in.glb> <out.glb> [--length 0.8] [--grip 0.15] [--tex 512]
```

The tool's long axis (its principal axis) along +Y, butt down (the end whose cross-section sits nearer the axis:
an axe or pick head flares at the top), scaled to `--length` metres, origin at the grip (`--grip` of the way up
from the butt, on the handle's centre line). Parented to a hand bone in three.js it sits in the palm pointing +Y.

### Your own scripts

`runBlender(path, args)` runs any script; print `BLENDER_KIT_RESULT {json}` to hand results back. Starfall's
terrain bakes (`tools/model-sprite/bake-textures.py`, `tile.py`) stay in Starfall and run this way:
`npx blender-kit run tools/model-sprite/bake-textures.py -- <out_dir>`.

## `merge-clips` — Meshy clips into one rigged GLB (no Blender)

```
blender-kit merge-clips <rigged.glb> <out.glb> [--inplace a,b] walk=<walking.glb> chop=<anim.glb>#Charged_Axe_Chop idle=<x.glb>#2 ...
```

Every Meshy clip file carries the same 24-bone skeleton as the rigged file, so each animation's channels are
re-pointed at the rigged file's nodes by bone name and its keyframes appended to the binary chunk; the rigged
file's own one-frame clip is dropped. A file's first animation is used unless `#<index>` or `#<name>` picks one
(Meshy's Animation request puts several actions in one file). (Blender's NLA export flattened every clip to two
keyframes — a T-pose in three.js — which is why this doesn't use Blender.)

- `--inplace a,b`: those clips' root motion is stripped: the Hips' horizontal track loses its linear drift and is
  re-centred on the rest pose (Meshy's work actions step forward and jump back each loop).
- **A clip from another rig** (its Hips rest height differs from the target's by more than 1%, e.g. a villager's
  clips on a taller minotaur) keeps only its bone rotations plus the Hips track, scaled by the rest heights' ratio;
  its other translation/scale tracks are the other rig's bone lengths and would squash this skeleton into it.

- **A clip under a differently turned armature** (Meshy's animation-library files for quadrupeds come Z-up: armature
  +90° about X, root −90°, while the rig and its walk/run are Y-up) has its top bones' tracks re-expressed in the
  rig's armature frame (local' = P_rig⁻¹ · P_clip · local), so the animal stays on its feet. Logged as `clip <name>:
  root re-expressed in the rig's armature frame`. `--inplace` looks for a bone named `Hips`; the quadruped rig's is
  `hips` (its clips don't drift).

Prints `clip <name>: N channels, K keyframes` per clip (and the retarget / in-place lines) and `wrote <out> (X MB bin)`.
API: `mergeClips(rigged, out, clips, { inplace, log })`, `mergeClipsGlb(glb, clips, o, load)` in memory,
`parseClipSpec("chop=file.glb#name")`, `parseGlb` / `readGlb` / `encodeGlb`.

## Working on it

`npm run build` (embeds `py/*.py`, then the two tsc builds); `npm test` runs `src/**/*.test.ts` (discovery on a
fake file system, argument building, result parsing, the bundled scripts, merge-clips on synthetic GLBs).
`BLENDER_KIT_LIVE=1 node --test dist/esm/live.test.js` adds one live run: a script's result line, then `sheet` on a
cube. Source imports use `.js`; no `import.meta` (the scripts are embedded so neither build has to find its files).

## For toejam

toejam's `tools/blender.py` (model builds from `pieces/<p>/blender/`, its `TOEJAM_RESULT` lines, the
`blender_kit.py` runner) and `tools/mesh_sheet.py` still work on their own. To adopt the kit: `findBlender()`
already honours `TOEJAM_BLENDER`; `mesh_sheet.py` can become `blender-kit sheet` (same views and output); its
builds could run through `runBlender(RUNNER, [job])` with the runner printing `BLENDER_KIT_RESULT` alongside
`TOEJAM_RESULT`. Nothing in toejam was changed.
