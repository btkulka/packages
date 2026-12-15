#!/usr/bin/env node
// blender-kit: Blender from a terminal, headless. See the package README.
import { listBlenders, findBlender, BlenderNotFound } from "../find.js";
import { runBlender, runBundled, BlenderError, tail } from "../run.js";
import { sheet } from "../ops.js";
import { mergeClips, parseClipSpec } from "../merge-clips.js";

const HELP = `blender-kit: Blender, headless, for Ben's apps.

  blender-kit find [--all]                         the Blender it uses (path, version); --all lists every install found
  blender-kit run <script.py> [-- args...]         run a Python script in Blender (-b --factory-startup -noaudio)
  blender-kit sheet <mesh.glb|obj> <out.jpg> [--size 480]
                                                   six look views + a contact sheet (needs Python with Pillow)
  blender-kit web-copy <in.glb> <out.glb> --tris N [--depth K] [--tex 1024] [--rebake 1] [--draco 1]
  blender-kit render-iso <model.glb> <out_dir> [--yaw D] [--size PX] [--depth K] [--elev 30] [--azim 45]
  blender-kit split-spin <in.glb> <out.glb> --axis x|z --centre cx,cy,cz --radius R [--span a,b] [--minz z]
                         [--miny y] [--maxdepth d] [--reach R --hub h] [--small n]
  blender-kit tool-web <in.glb> <out.glb> [--length 0.8] [--grip 0.15] [--tex 512]
  blender-kit merge-clips <rigged.glb> <out.glb> [--inplace a,b] name=<clip.glb>[#index|#name] ...
                                                   Meshy clips into a rigged GLB, by bone name (no Blender)

Blender is found from BLENDER_PATH / BLENDER / TOEJAM_BLENDER, else the newest working install under D:/tools,
C:/Program Files/Blender Foundation, D:/blender, else PATH. Installs without blender.crt are skipped (they don't start).
`;

const BUNDLED: Record<string, string> = {
  "web-copy": "web_copy",
  "render-iso": "render_iso",
  "split-spin": "split_spin",
  "tool-web": "tool_web",
};

async function main(argv: string[]): Promise<number> {
  const [op, ...rest] = argv;
  if (!op || op === "--help" || op === "-h" || op === "help") {
    process.stdout.write(HELP);
    return op ? 0 : 2;
  }
  const echo = (line: string) => process.stdout.write(line + "\n");

  if (op === "find") {
    if (rest.includes("--all")) {
      for (const b of listBlenders()) echo(`${b.ok ? "ok " : "-- "} ${b.version ?? "?"}  ${b.path}  (${b.source}${b.reason ? `: ${b.reason}` : ""})`);
      return 0;
    }
    const b = findBlender();
    echo(`${b.path}  (Blender ${b.version ?? "?"}, from ${b.source})`);
    return 0;
  }

  if (op === "run") {
    const [script, ...more] = rest;
    if (!script) throw new Error("run needs a script: blender-kit run <script.py> [-- args]");
    const args = more[0] === "--" ? more.slice(1) : more;
    const r = await runBlender(script, args, { onLine: echo, allowFailure: true });
    return r.code ?? 1;
  }

  if (op === "sheet") {
    const [mesh, out, ...more] = rest;
    if (!mesh || !out) throw new Error("sheet needs <mesh> <out.jpg>");
    const i = more.indexOf("--size");
    const size = i >= 0 ? Number(more[i + 1]) : undefined;
    const r = await sheet(mesh, out, { size });
    echo(r.summary);
    echo(out);
    return 0;
  }

  if (op in BUNDLED) {
    const [input, output] = rest;
    if (!input || !output) throw new Error(`${op} needs <in> <out>: blender-kit ${op} --help`);
    // The scripts parse their own flags (the same names as the options above), so pass them through as given.
    const r = await runBundled(BUNDLED[op]!, rest, {
      onLine: (l) => {
        // Blender's own chatter (import timings, "Fra:" lines) stays out; the scripts' lines come through.
        if (/^(WEBMODEL|SPLIT|TOOL|wrote|BLENDER_KIT_RESULT|Traceback|Error|\s+File )/.test(l)) echo(l);
      },
    });
    return r.code ?? 0;
  }

  if (op === "merge-clips") {
    const args = [...rest];
    const ip = args.indexOf("--inplace");
    const inplace = ip >= 0 ? args.splice(ip, 2)[1]!.split(",") : [];
    const [src, dst, ...pairs] = args;
    if (!src || !dst || !pairs.length) {
      process.stderr.write("usage: blender-kit merge-clips <rigged.glb> <out.glb> [--inplace a,b] name=<clip.glb>[#sel] ...\n");
      return 2;
    }
    mergeClips(src, dst, pairs.map(parseClipSpec), { inplace, log: echo });
    return 0;
  }

  process.stderr.write(`Unknown op ${op}.\n\n${HELP}`);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e: unknown) => {
    if (e instanceof BlenderError) process.stderr.write(`${e.message.split("\n")[0]}\n${tail(e.run, 30)}\n`);
    else if (e instanceof BlenderNotFound) process.stderr.write(`${e.message}\n`);
    else process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  },
);
