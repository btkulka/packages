// The bundled operations, each a Blender script in py/: options in, the script's result line out.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { bundledScriptPath, runBundled, type RunOptions, type RunResult } from "./run.js";

/** `--flag value` pairs for the scripts' `opt = dict(zip(argv[2::2], argv[3::2]))` parsing; undefined skipped. */
export function flags(o: Record<string, string | number | boolean | undefined>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === false) continue;
    out.push(`--${k}`, v === true ? "1" : String(v));
  }
  return out;
}

export interface WebCopyOptions {
  /** Target triangles (default 5000). */
  tris?: number;
  /** Stretch front-to-back (default 1). */
  depth?: number;
  /** Max texture size (default 1024). */
  tex?: number;
  /** Weld, decimate, re-unwrap and bake the full model's colour on (clean, slower). */
  rebake?: boolean;
  draco?: boolean;
}

export interface WebCopyResult {
  op: "web-copy";
  out: string;
  tris_in: number;
  tris_out: number;
  size: number[];
}

/** A lighter copy of a model: decimated, centred, base at 0, widest footprint side 1, small texture. */
export async function webCopy(input: string, output: string, o: WebCopyOptions = {}, run: RunOptions = {}) {
  const r = await runBundled(
    "web_copy",
    [input, output, ...flags({ tris: o.tris, depth: o.depth, tex: o.tex, rebake: o.rebake, draco: o.draco })],
    run,
  );
  return { ...(r.result as WebCopyResult), run: r };
}

export interface RenderIsoOptions {
  yaw?: number;
  depth?: number;
  size?: number;
  /** Camera degrees down (default 30: a 2:1 isometric). */
  elev?: number;
  /** Camera degrees round (default 45). */
  azim?: number;
}

export interface RenderIsoMeta {
  model: string;
  yaw: number;
  size: number;
  anchor: [number, number];
  base_side_units: number;
  base_diagonal_px: number;
}

/** Render a model to <name>__flat.png and <name>__toon.png at an isometric camera, with <name>.json (anchor, base size). */
export async function renderIso(model: string, outDir: string, o: RenderIsoOptions = {}, run: RunOptions = {}) {
  const r = await runBundled(
    "render_iso",
    [model, outDir, ...flags({ yaw: o.yaw, size: o.size, depth: o.depth, elev: o.elev, azim: o.azim })],
    run,
  );
  return { ...(r.result as { op: "render-iso"; name: string; meta: RenderIsoMeta; files: string[]; meta_file: string }), run: r };
}

export interface SplitSpinOptions {
  axis: "x" | "z";
  centre: [number, number, number];
  radius: number;
  span?: [number, number];
  minz?: number;
  miny?: number;
  maxdepth?: number;
  reach?: number;
  hub?: number;
  small?: number;
}

/** Move a model's turning part (pieces wholly inside a disc round an axle) into its own node "spin", origin on the axle. */
export async function splitSpin(input: string, output: string, o: SplitSpinOptions, run: RunOptions = {}) {
  const r = await runBundled(
    "split_spin",
    [
      input,
      output,
      ...flags({
        axis: o.axis,
        centre: o.centre.join(","),
        radius: o.radius,
        span: o.span?.join(","),
        minz: o.minz,
        miny: o.miny,
        maxdepth: o.maxdepth,
        reach: o.reach,
        hub: o.hub,
        small: o.small,
      }),
    ],
    run,
  );
  return { ...(r.result as { op: "split-spin"; out: string; pieces: number; verts: number }), run: r };
}

export interface ToolWebOptions {
  /** Metres (default 0.8). */
  length?: number;
  /** Grip point as a fraction of the length up from the butt (default 0.15). */
  grip?: number;
  /** Max texture size (default 512). */
  tex?: number;
}

/** A hand tool laid along +Y, butt down, origin at the grip, scaled to its length. */
export async function toolWeb(input: string, output: string, o: ToolWebOptions = {}, run: RunOptions = {}) {
  const r = await runBundled("tool_web", [input, output, ...flags({ length: o.length, grip: o.grip, tex: o.tex })], run);
  return { ...(r.result as { op: "tool-web"; out: string; tris: number }), run: r };
}

export interface SheetManifest {
  model: string;
  tris: number;
  /** wide, tall, deep */
  size: [number, number, number];
  files: string[];
  warnings: string[];
  views: string[];
  vertex_colors: boolean;
  textured: boolean;
}

export interface SheetOptions {
  /** Each view's render size (default 480). */
  size?: number;
  /** System Python with Pillow for the compositing (default env PYTHON, else "python"). */
  python?: string;
}

/**
 * A look sheet of a mesh: six views rendered in Blender into `<out dir>/<model>_views/`, then laid out into one JPEG
 * at `out` by system Python with Pillow. Returns the manifest and the summary line mesh_sheet.py printed.
 */
export async function sheet(mesh: string, out: string, o: SheetOptions = {}, run: RunOptions = {}) {
  const src = resolve(mesh);
  const model = basename(src, extname(src));
  const look = join(dirname(resolve(out)), `${model}_views`);
  const tmp = mkdtempSync(join(tmpdir(), "blender-kit-sheet-"));
  const job = join(tmp, "job.json");
  writeFileSync(job, JSON.stringify({ source: src, look, model, size: o.size ?? 480 }));
  let r: RunResult;
  try {
    r = await runBundled("sheet_render", [job], run);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  const man = r.result as SheetManifest;
  const python = o.python ?? process.env.PYTHON ?? "python";
  const composed = spawnSync(python, [bundledScriptPath("sheet_compose"), join(look, `${model}.manifest.json`), resolve(out)], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (composed.status !== 0) {
    throw new Error(
      `The views are in ${look}, but composing the sheet failed (${python} with Pillow): ${(composed.stderr || composed.stdout || String(composed.error)).trim()}`,
    );
  }
  const summary = composed.stdout.trim().split(/\r?\n/)[0] ?? "";
  return { manifest: man, out: resolve(out), views: look, summary, run: r };
}
