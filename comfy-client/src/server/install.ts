// Finding a ComfyUI install: a folder with main.py and a Python to run it with (its venv, a portable build's
// python_embeded, or, when allowed, python on PATH). Nothing here knows where Ben keeps ComfyUI: the app passes the
// folder, candidate folders, or an environment to read COMFY_DIR / COMFY_PYTHON from.

import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { findExecutable } from "@btkulka/proc-kit";

export interface ComfyInstall {
  /** The folder ComfyUI runs in (holds main.py). */
  dir: string;
  /** main.py. */
  main: string;
  /** The Python that runs it. */
  python: string;
  /** Where the Python came from. */
  kind: "given" | "venv" | "portable" | "path";
}

export interface FindComfyOptions {
  /** The ComfyUI folder (or a portable build's root, holding ComfyUI/ and python_embeded/). Tried first. */
  dir?: string;
  /** The Python to use, overriding the search inside the folder. */
  python?: string;
  /** More folders to try, in order, after `dir` and the environment's COMFY_DIR. */
  candidates?: string[];
  /** Read COMFY_DIR and COMFY_PYTHON from here (pass process.env to honour them). Nothing is read by default. */
  env?: Record<string, string | undefined>;
  /** Fall back to `python` / `python3` on PATH when the folder has no venv. Default false. */
  allowPathPython?: boolean;
}

const VENV_PYTHONS = [
  join("venv", "Scripts", "python.exe"),
  join(".venv", "Scripts", "python.exe"),
  join("venv", "bin", "python"),
  join(".venv", "bin", "python"),
];

/** The install at one folder, or null when it has no main.py or no Python can be found for it. */
export function comfyInstallAt(dir: string, o: { python?: string; allowPathPython?: boolean } = {}): ComfyInstall | null {
  let root = resolve(dir);
  // A portable build's root: ComfyUI/ beside python_embeded/.
  if (!existsSync(join(root, "main.py")) && existsSync(join(root, "ComfyUI", "main.py"))) root = join(root, "ComfyUI");
  const main = join(root, "main.py");
  if (!existsSync(main)) return null;
  if (o.python) return existsSync(o.python) ? { dir: root, main, python: o.python, kind: "given" } : null;
  for (const rel of VENV_PYTHONS) {
    const p = join(root, rel);
    if (existsSync(p)) return { dir: root, main, python: p, kind: "venv" };
  }
  const embedded = join(dirname(root), "python_embeded", "python.exe");
  if (existsSync(embedded)) return { dir: root, main, python: embedded, kind: "portable" };
  if (o.allowPathPython) {
    const p = findExecutable("python") ?? findExecutable("python3");
    if (p) return { dir: root, main, python: p, kind: "path" };
  }
  return null;
}

/**
 * The first usable install among `dir`, the environment's COMFY_DIR (with COMFY_PYTHON), and `candidates`; null
 * when none is. `comfyInstallSearch` says what was tried.
 */
export function findComfyInstall(o: FindComfyOptions = {}): ComfyInstall | null {
  for (const c of comfyInstallSearch(o)) {
    const found = comfyInstallAt(c.dir, { python: c.python, allowPathPython: o.allowPathPython });
    if (found) return found;
  }
  return null;
}

/** The folders `findComfyInstall` tries, in order, each with the Python it was told to use. */
export function comfyInstallSearch(o: FindComfyOptions = {}): Array<{ dir: string; python?: string }> {
  const out: Array<{ dir: string; python?: string }> = [];
  const envDir = o.env?.COMFY_DIR?.trim();
  const envPython = o.env?.COMFY_PYTHON?.trim() || undefined;
  if (o.dir) out.push({ dir: o.dir, python: o.python ?? envPython });
  if (envDir) out.push({ dir: envDir, python: o.python ?? envPython });
  for (const d of o.candidates ?? []) out.push({ dir: d, python: o.python });
  const seen = new Set<string>();
  return out.filter((c) => {
    const k = resolve(c.dir).toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
