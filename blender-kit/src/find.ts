// Finding Blender on this machine: an env override, else the newest working install in the usual places, else PATH.
import { existsSync, readdirSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

/** What discovery touches, so tests can hand in a fake machine. */
export interface FindDeps {
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  exists(path: string): boolean;
  isDir(path: string): boolean;
  readdir(path: string): string[];
}

export const nodeDeps: FindDeps = {
  env: process.env,
  platform: process.platform,
  exists: (p) => existsSync(p),
  isDir: (p) => {
    try {
      return statSync(p).isDirectory();
    } catch {
      return false;
    }
  },
  readdir: (p) => {
    try {
      return readdirSync(p);
    } catch {
      return [];
    }
  },
};

export interface BlenderInstall {
  path: string;
  /** "5.2" from the install's version folder; null when there is none (a PATH shim, a Mac app). */
  version: string | null;
  /** Where it came from: an env variable's name, "search" or "PATH". */
  source: string;
  /** False when the install is known not to start. */
  ok: boolean;
  reason?: string;
}

/** Env variables read, in order. TOEJAM_BLENDER is toejam's own override. */
export const ENV_VARS = ["BLENDER_PATH", "BLENDER", "TOEJAM_BLENDER"];

/** Folders whose children are Blender installs (`<root>/<install>/blender.exe`). */
const WIN_ROOTS = ["D:/tools", "C:/Program Files/Blender Foundation", "C:/tools"];
/** Installs that are themselves the folder (`<dir>/blender.exe`). */
const WIN_DIRS = ["D:/blender", "C:/blender"];
const MAC = ["/Applications/Blender.app/Contents/MacOS/Blender"];
const LINUX = ["/usr/bin/blender", "/usr/local/bin/blender", "/snap/bin/blender", "/opt/blender/blender"];

function exe(platform: NodeJS.Platform): string {
  return platform === "win32" ? "blender.exe" : "blender";
}

/** The install's version: its `N.N` child folder (Blender ships its Python and scripts in one). */
export function installVersion(path: string, deps: FindDeps = nodeDeps): string | null {
  const vs = deps
    .readdir(dirname(path))
    .filter((d) => /^\d+\.\d+$/.test(d))
    .sort(compareVersions);
  return vs.length ? vs[vs.length - 1]! : null;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * Whether an install starts. On Windows a portable Blender needs its `blender.crt` folder (the C runtime manifest)
 * next to blender.exe: D:/blender (4.1, what .blend files open with on Ben's PC) lacks it and exits at once.
 */
export function checkInstall(path: string, deps: FindDeps = nodeDeps): { ok: boolean; reason?: string } {
  if (!deps.exists(path)) return { ok: false, reason: "not there" };
  if (deps.platform === "win32" && !deps.isDir(join(dirname(path), "blender.crt"))) {
    return { ok: false, reason: "no blender.crt folder next to it (this install doesn't start)" };
  }
  return { ok: true };
}

/** Every Blender found, newest working first. Env overrides come first whatever their version. */
export function listBlenders(deps: FindDeps = nodeDeps): BlenderInstall[] {
  const out: BlenderInstall[] = [];
  const seen = new Set<string>();
  const add = (path: string, source: string) => {
    const key = path.replace(/\\/g, "/").toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const check = checkInstall(path, deps);
    out.push({ path, version: installVersion(path, deps), source, ...check });
  };
  for (const v of ENV_VARS) {
    const p = deps.env[v];
    if (p) add(p, v);
  }
  const found: BlenderInstall[] = [];
  const name = exe(deps.platform);
  const searchAdd = (path: string) => {
    if (!deps.exists(path)) return;
    const key = path.replace(/\\/g, "/").toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ path, version: installVersion(path, deps), source: "search", ...checkInstall(path, deps) });
  };
  if (deps.platform === "win32") {
    for (const root of WIN_ROOTS) {
      for (const child of deps.readdir(root)) {
        if (!/blender/i.test(child) && !/Blender Foundation/.test(root)) continue;
        const dir = `${root}/${child}`;
        if (!deps.isDir(dir)) continue;
        searchAdd(`${dir}/${name}`);
        // D:/tools/blender/<blender-5.2.4-windows-x64>/blender.exe: one level deeper.
        for (const inner of deps.readdir(dir)) {
          if (deps.isDir(`${dir}/${inner}`)) searchAdd(`${dir}/${inner}/${name}`);
        }
      }
    }
    for (const dir of WIN_DIRS) searchAdd(`${dir}/${name}`);
  } else {
    for (const p of deps.platform === "darwin" ? MAC : LINUX) searchAdd(p);
  }
  found.sort((a, b) => Number(b.ok) - Number(a.ok) || compareVersions(b.version ?? "0", a.version ?? "0"));
  out.push(...found);
  for (const dir of (deps.env.PATH ?? deps.env.Path ?? "").split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, name);
    if (deps.exists(p)) add(p, "PATH");
  }
  return out;
}

export class BlenderNotFound extends Error {
  constructor(message: string, readonly tried: BlenderInstall[]) {
    super(message);
    this.name = "BlenderNotFound";
  }
}

/**
 * The Blender to use: an env variable (BLENDER_PATH, BLENDER, TOEJAM_BLENDER) when set (an error if it points at
 * nothing), else the newest working install found, else `blender` on PATH.
 */
export function findBlender(deps: FindDeps = nodeDeps): BlenderInstall {
  const all = listBlenders(deps);
  for (const v of ENV_VARS) {
    const p = deps.env[v];
    if (!p) continue;
    const hit = all.find((b) => b.source === v)!;
    if (!hit.ok) throw new BlenderNotFound(`${v} points at ${p}, which ${hit.reason}`, all);
    return hit;
  }
  const ok = all.find((b) => b.ok);
  if (ok) return ok;
  throw new BlenderNotFound(
    "No working Blender found. Install Blender (a portable zip under D:/tools/blender/ works) or set BLENDER_PATH." +
      (all.length ? ` Skipped: ${all.map((b) => `${b.path} (${b.reason})`).join("; ")}` : ""),
    all,
  );
}
