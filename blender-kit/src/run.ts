// Running a Python script in Blender, headless: argument building, output capture, result lines, timeouts.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findBlender } from "./find.js";
import { PY } from "./py.generated.js";

/** A script reports what it made on one line: this marker, a space, then JSON. */
export const RESULT_MARKER = "BLENDER_KIT_RESULT ";

export interface BlenderArgsOptions {
  /** --factory-startup: ignore the user's prefs and add-ons (default true). */
  factoryStartup?: boolean;
  /** -noaudio (default true). */
  noAudio?: boolean;
}

/** Blender's command line for a script: background, exit code 1 on a Python error, the script's own args after `--`. */
export function blenderArgs(script: string, args: string[] = [], o: BlenderArgsOptions = {}): string[] {
  return [
    "-b",
    ...(o.factoryStartup === false ? [] : ["--factory-startup"]),
    ...(o.noAudio === false ? [] : ["-noaudio"]),
    "--python-exit-code",
    "1",
    "--python",
    script,
    "--",
    ...args,
  ];
}

/** Every `BLENDER_KIT_RESULT {...}` line in some output, parsed. Lines that don't parse are skipped. */
export function parseResults(text: string): unknown[] {
  const out: unknown[] = [];
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(RESULT_MARKER);
    if (i !== 0) continue;
    try {
      out.push(JSON.parse(line.slice(RESULT_MARKER.length)));
    } catch {
      /* a truncated or hand-written line: not a result */
    }
  }
  return out;
}

export interface RunOptions extends BlenderArgsOptions {
  /** blender.exe; default findBlender(). */
  blender?: string;
  /** Kill Blender after this long (default 15 minutes). */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Every output line as it comes (stdout and stderr). */
  onLine?: (line: string, stream: "stdout" | "stderr") => void;
  /** Resolve with the failure instead of throwing (code != 0). */
  allowFailure?: boolean;
  cwd?: string;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  /** Every result line's JSON, in order. */
  results: unknown[];
  /** The last result line's JSON, or null. */
  result: unknown;
  ms: number;
  timedOut: boolean;
}

export class BlenderError extends Error {
  constructor(message: string, readonly run: RunResult) {
    super(message);
    this.name = "BlenderError";
  }
}

/** The last `n` lines of Blender's output, for an error message. */
export function tail(run: Pick<RunResult, "stdout" | "stderr">, n = 30): string {
  return `${run.stdout}\n${run.stderr}`.trim().split(/\r?\n/).slice(-n).join("\n");
}

/** Run a Python script file in Blender (headless). */
export function runBlender(script: string, args: string[] = [], o: RunOptions = {}): Promise<RunResult> {
  const blender = o.blender ?? findBlender().path;
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(blender, blenderArgs(script, args, o), { cwd: o.cwd, windowsHide: true });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const pending: Record<"stdout" | "stderr", string> = { stdout: "", stderr: "" };
    const feed = (stream: "stdout" | "stderr", chunk: Buffer) => {
      const text = chunk.toString("utf8");
      if (stream === "stdout") stdout += text;
      else stderr += text;
      if (!o.onLine) return;
      pending[stream] += text;
      const lines = pending[stream].split(/\r?\n/);
      pending[stream] = lines.pop() ?? "";
      for (const l of lines) o.onLine(l, stream);
    };
    child.stdout.on("data", (c: Buffer) => feed("stdout", c));
    child.stderr.on("data", (c: Buffer) => feed("stderr", c));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, o.timeoutMs ?? 15 * 60_000);
    const onAbort = () => child.kill();
    o.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (e) => {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", onAbort);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", onAbort);
      for (const s of ["stdout", "stderr"] as const) if (pending[s] && o.onLine) o.onLine(pending[s], s);
      const results = parseResults(stdout);
      const run: RunResult = {
        code,
        stdout,
        stderr,
        results,
        result: results.length ? results[results.length - 1] : null,
        ms: Date.now() - t0,
        timedOut,
      };
      if (o.signal?.aborted) return reject(new BlenderError("Blender run aborted", run));
      if (timedOut) return reject(new BlenderError(`Blender timed out after ${run.ms} ms:\n${tail(run)}`, run));
      if (code !== 0 && !o.allowFailure) return reject(new BlenderError(`Blender exited ${code}:\n${tail(run)}`, run));
      resolve(run);
    });
  });
}

/** The bundled scripts' names (py/*.py). */
export function bundledScripts(): string[] {
  return Object.keys(PY);
}

/** A bundled script written to a temp file (once per content: the name carries its hash), returning the path. */
export function bundledScriptPath(name: string, dir = join(tmpdir(), "blender-kit")): string {
  const text = PY[name];
  if (text === undefined) throw new Error(`No bundled script ${name} (have: ${bundledScripts().join(", ")})`);
  const hash = createHash("sha1").update(text).digest("hex").slice(0, 10);
  const path = join(dir, `${name}-${hash}.py`);
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, text);
  }
  return path;
}

/** Run one of the bundled scripts (web_copy, render_iso, split_spin, tool_web, sheet_render) with its own args. */
export function runBundled(name: string, args: string[] = [], o: RunOptions = {}): Promise<RunResult> {
  return runBlender(bundledScriptPath(name), args, o);
}
