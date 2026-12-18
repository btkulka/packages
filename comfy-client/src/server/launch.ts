// ComfyUI as a detached server: launched so it outlives the caller (its output to a log file), found again by its
// PID file or by who listens on its port, stopped, restarted. For a ComfyUI the app keeps an eye on while it runs,
// see supervisor.ts.

import os from "node:os";
import type { ChildProcess } from "node:child_process";
import { freePort, killTree, pidsOnPort, spawnDetached, type SpawnDetachedOptions } from "@btkulka/proc-kit";
import { ComfyServerError } from "./errors.js";
import { baseUrl, isComfyUp, waitComfyReady, type HealthSnapshot } from "./health.js";
import { findComfyInstall, type ComfyInstall, type FindComfyOptions } from "./install.js";
import { clearComfyPid, livePid, writeComfyPid } from "./pidfile.js";

export const DEFAULT_COMFY_URL = "http://127.0.0.1:8188";

export interface ComfyEndpoint {
  url: string;
  host: string;
  port: number;
}

/** The URL without a trailing slash, its host and its port (80 / 443 when it names none). */
export function comfyEndpoint(url: string = DEFAULT_COMFY_URL): ComfyEndpoint {
  const u = new URL(url);
  const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
  return { url: baseUrl(url), host: u.hostname.replace(/^\[|\]$/g, ""), port };
}

export interface ComfyArgsOptions {
  /** Where it listens. Default the URL's host; nothing is passed for 127.0.0.1 / localhost (ComfyUI's default). */
  listen?: string;
  port: number;
  /** Pass --disable-auto-launch (don't open a browser). Default true. */
  disableAutoLaunch?: boolean;
  /** More ComfyUI flags (--lowvram, --reserve-vram 1.0, --fp8_e4m3fn-unet…). */
  flags?: string[];
}

/** ComfyUI's arguments after main.py. */
export function comfyArgs(o: ComfyArgsOptions): string[] {
  const args = ["--port", String(o.port)];
  if (o.listen && !/^(127\.0\.0\.1|localhost)$/i.test(o.listen)) args.push("--listen", o.listen);
  if (o.disableAutoLaunch ?? true) args.push("--disable-auto-launch");
  args.push(...(o.flags ?? []));
  return args;
}

/** Split a flag string ("--lowvram --reserve-vram 1.0") into arguments: what an env var like COMFY_FLAGS holds. */
export const splitFlags = (s: string | undefined | null): string[] => (s ?? "").trim().split(/\s+/).filter(Boolean);

/**
 * process.env with Python's stdio forced to UTF-8: custom nodes that log emoji otherwise crash ComfyUI under
 * Windows' cp1252 console encoding (UnicodeEncodeError at startup).
 */
export function comfyEnv(extra: NodeJS.ProcessEnv = {}, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...base, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", ...extra };
}

export type Priority = "normal" | "below-normal" | "low" | number;

/** Lower a process's priority; false when the OS refused. */
export function setPriority(pid: number, p: Priority): boolean {
  const n = typeof p === "number" ? p : p === "low" ? os.constants.priority.PRIORITY_LOW : p === "below-normal" ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_NORMAL;
  try {
    os.setPriority(pid, n);
    return true;
  } catch {
    return false;
  }
}

export interface LaunchOptions {
  /** The install to run (`findComfyInstall`), or what to find it with. */
  install: ComfyInstall | FindComfyOptions;
  /** Where it will serve. Default http://127.0.0.1:8188. Its port is passed as --port. */
  url?: string;
  /** --listen (default the URL's host). "0.0.0.0" to serve the LAN. */
  listen?: string;
  /** More ComfyUI flags. */
  flags?: string[];
  /** Default true. */
  disableAutoLaunch?: boolean;
  /** Added over `comfyEnv()` (UTF-8 stdio): OMP_NUM_THREADS, PYTORCH_CUDA_ALLOC_CONF… */
  env?: NodeJS.ProcessEnv;
  /** The whole environment instead of process.env + UTF-8 + `env`. */
  replaceEnv?: NodeJS.ProcessEnv;
  /** Append its stdout and stderr here. Without it output is discarded. */
  log?: string;
  /** "a" (default) appends; "w" starts the log empty. */
  logMode?: "a" | "w";
  /** Write a PID file here (pid, startedAt, supervisorPid, port). */
  pidFile?: string;
  /** Lower its priority after the start (a small machine). */
  priority?: Priority;
  /** Called when the program can't be started (reported asynchronously). */
  onError?: (err: Error) => void;
  /** Stands in for proc-kit's spawnDetached (tests). */
  spawn?: (command: string, args: string[], opts: SpawnDetachedOptions) => ChildProcess;
}

export interface Launched {
  pid: number;
  url: string;
  port: number;
  install: ComfyInstall;
  /** Everything after the Python: main.py and the flags. */
  args: string[];
  log: string | null;
}

function resolveInstall(i: ComfyInstall | FindComfyOptions): ComfyInstall {
  if ("main" in i && "python" in i && typeof i.python === "string" && "kind" in i) return i as ComfyInstall;
  const found = findComfyInstall(i as FindComfyOptions);
  if (!found) {
    const o = i as FindComfyOptions;
    const where = [o.dir, o.env?.COMFY_DIR, ...(o.candidates ?? [])].filter(Boolean).join(", ") || "(no folder given)";
    throw new ComfyServerError("no-install", `No ComfyUI install found (main.py and a Python for it) in: ${where}.`);
  }
  return found;
}

/**
 * Start ComfyUI detached and return at once (it takes 30-60 s to answer: `waitComfyReady`). Throws
 * ComfyServerError "no-install" or "spawn-failed". Doesn't check whether one is already running: `ensureComfy` does.
 */
export function launchComfy(o: LaunchOptions): Launched {
  const install = resolveInstall(o.install);
  const ep = comfyEndpoint(o.url);
  const args = [install.main, ...comfyArgs({ port: ep.port, listen: o.listen ?? ep.host, disableAutoLaunch: o.disableAutoLaunch, flags: o.flags })];
  let child: ChildProcess;
  try {
    child = (o.spawn ?? spawnDetached)(install.python, args, {
      cwd: install.dir,
      env: o.replaceEnv ?? comfyEnv(o.env),
      log: o.log,
      logMode: o.logMode,
      onError: o.onError,
    });
  } catch (err) {
    throw new ComfyServerError("spawn-failed", `Could not start ComfyUI: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
  }
  if (!child.pid) throw new ComfyServerError("spawn-failed", `ComfyUI did not start (${install.python}).`);
  if (o.priority && o.priority !== "normal") setPriority(child.pid, o.priority);
  if (o.pidFile) writeComfyPid(o.pidFile, child.pid, { port: ep.port });
  return { pid: child.pid, url: ep.url, port: ep.port, install, args, log: o.log ?? null };
}

export interface EnsureOptions extends LaunchOptions {
  /** Wait for it to answer after a launch: true (75 s) or a timeout in ms. Default false: return at once. */
  wait?: boolean | number;
  /** Headers for the health check. */
  headers?: Record<string, string>;
}

export type EnsureResult =
  | { state: "running"; url: string; pid: number | null }
  | { state: "launched"; url: string; pid: number; launched: Launched; health?: HealthSnapshot };

/**
 * ComfyUI up at `url`: nothing is done when it already answers; else it is launched (and, with `wait`, waited for).
 * Throws ComfyServerError "no-install", "spawn-failed", or "not-up" (only with `wait`).
 */
export async function ensureComfy(o: EnsureOptions): Promise<EnsureResult> {
  const ep = comfyEndpoint(o.url);
  if (await isComfyUp(ep.url, { headers: o.headers })) return { state: "running", url: ep.url, pid: o.pidFile ? livePid(o.pidFile) : null };
  const launched = launchComfy(o);
  if (!o.wait) return { state: "launched", url: ep.url, pid: launched.pid, launched };
  const health = await waitComfyReady(ep.url, { timeoutMs: typeof o.wait === "number" ? o.wait : undefined, headers: o.headers });
  return { state: "launched", url: ep.url, pid: launched.pid, launched, health };
}

export interface StopOptions {
  /** Its URL (for the port). Default http://127.0.0.1:8188. */
  url?: string;
  /** Kill the pid in this file first (and remove the file). */
  pidFile?: string;
  /** Also kill whatever listens on the port (a ComfyUI started some other way). Default true. */
  byPort?: boolean;
  /** How long to wait for the port to be released. Default 10 000 (a CUDA process takes a moment). */
  timeoutMs?: number;
}

export interface StopResult {
  /** Process trees killed. */
  killed: number[];
  /** Listeners left alone (this process, already gone, not ours). */
  skipped: number[];
  /** Nothing listens on the port now. */
  free: boolean;
}

/** Stop ComfyUI: the PID file's process tree, then anything still listening on the port. Never throws. */
export async function stopComfy(o: StopOptions = {}): Promise<StopResult> {
  const ep = comfyEndpoint(o.url);
  const killed: number[] = [];
  if (o.pidFile) {
    const pid = livePid(o.pidFile);
    if (pid && (await killTree(pid))) killed.push(pid);
    clearComfyPid(o.pidFile);
  }
  if (o.byPort === false) return { killed, skipped: [], free: (await pidsOnPort(ep.port)).length === 0 };
  const r = await freePort(ep.port, { timeoutMs: o.timeoutMs ?? 10_000 });
  return { killed: [...killed, ...r.killed], skipped: r.skipped, free: r.free };
}

export interface RestartResult {
  stopped: StopResult;
  launched: Launched;
  health?: HealthSnapshot;
}

/**
 * Stop whatever serves `url` (PID file, then port) and launch a fresh ComfyUI. Throws ComfyServerError "port-busy"
 * when the port is still held, else as `ensureComfy`.
 */
export async function restartComfy(o: EnsureOptions & Pick<StopOptions, "byPort" | "timeoutMs">): Promise<RestartResult> {
  const stopped = await stopComfy({ url: o.url, pidFile: o.pidFile, byPort: o.byPort, timeoutMs: o.timeoutMs });
  if (!stopped.free) throw new ComfyServerError("port-busy", `Port ${comfyEndpoint(o.url).port} is still held after the stop (pids ${stopped.skipped.join(", ") || "?"}); not relaunching.`);
  const launched = launchComfy(o);
  if (!o.wait) return { stopped, launched };
  const health = await waitComfyReady(launched.url, { timeoutMs: typeof o.wait === "number" ? o.wait : undefined, headers: o.headers });
  return { stopped, launched, health };
}
