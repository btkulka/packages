# blender-kit

Blender, headless, for Ben's apps (`@btkulka/blender-kit`), and the `blender-kit` CLI. README.md is the reference.

## Brief
Ben, Dec 15 2026, from the Starfall panel chat: "we're using toejam for blender work? let's honestly just package
out a blender adapter that can be used here instead." Starfall's /model-sprite pipeline had grown scripts in
`starfall/tools/model-sprite/` (web-model, render, split-spin, tool-web, merge-clips) and borrowed toejam's
`tools/mesh_sheet.py` for check sheets. This package holds the generic ones; Starfall's own recipes
(`bake-textures.py`, `tile.py`, `post*.py`) stay in Starfall and run through `runBlender` / `blender-kit run`.

## State (Dec 15 2026)
- Discovery (`find.ts`): env BLENDER_PATH / BLENDER / TOEJAM_BLENDER, then the newest working install (version from
  the `N.N` folder), then PATH; skips installs without `blender.crt` (D:/blender 4.1 doesn't start).
- Runner (`run.ts`): `-b --factory-startup -noaudio --python-exit-code 1 --python <s> -- <args>`, `BLENDER_KIT_RESULT
  {json}` lines, timeouts, AbortSignal, `onLine`. Bundled scripts are embedded from `py/` at build time.
- Ops (`ops.ts`, `py/`): sheet (toejam's mesh_sheet: Blender half + Pillow compositor), web-copy, render-iso (adds
  `--elev`/`--azim`), split-spin, tool-web: ported verbatim plus a result line.
- `merge-clips.ts`: Starfall's merge-clips.mjs ported (selectors, --inplace, cross-rig retarget).
- Proven on Dec 15: merge-clips output byte-identical to the old script for villager-f-01's 10 clips and the
  minotaur's cross-rig merge; `sheet` on goblin-01.glb pixel-identical to toejam's mesh_sheet; web-copy and
  tool-web identical through the shims and the CLI; render-iso writes its PNGs and JSON. split-spin not re-run
  (verbatim port + result line).
- Tests: 14 unit + 1 live (`BLENDER_KIT_LIVE=1`), passing.
- Starfall depends on it (`file:../packages/blender-kit`); its `tools/model-sprite/{web-model,render,split-spin,
  tool-web}.py` and `merge-clips.mjs` are shims onto the kit. toejam not switched (README › For toejam).
- `merge-rig.py` (Blender NLA merge) was not ported: it flattened clips to two keyframes; merge-clips replaces it.
- Dec 20 2026: merge-clips re-expresses a clip's top-bone tracks when its armature node is turned or moved differently
  from the rig's (Meshy's quadruped library clips are Z-up; Starfall's boars lay on their side in idle without it).
  Files whose frames match are unchanged. Test added (16 tests: 15 + 1 live, passing).
