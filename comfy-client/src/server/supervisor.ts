// ComfyUI run as this process's child and kept up: its output teed to a day's log file (and a terminal, and a
// listener), a PID file, ready only once /system_stats answers, and restarted after a crash with growing delays and
// a cap (by default 3 restarts within 60 s, then it gives up with a crash dump to read). From orson's
// src/comfy/supervisor.ts, with every path and port an option.

import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import type { Writable } from "node:stream";
import { isAlive, killTree } from "@btkulka/proc-kit";
import { ComfyServerError } from "./errors.js";
import { waitComfyReady, type HealthSnapshot } from "./health.js";
import { findComfyInstall, type ComfyInstall, type FindComfyOptions } from "./install.js";
import { comfyArgs, comfyEndpoint, comfyEnv, setPriority, type Priority } from "./launch.js";
import { crashLogPath, dayLogPath, LogTee } from "./logs.js";
import { clearComfyPid, writeComfyPid } from "./pidfile.js";

export type SupervisorState = "idle" | "starting" | "ready" | "crashed-retrying" | "giving-up" | "stopped";

export interface SupervisorStatus {
  state: SupervisorState;
  pid: number | null;
  alive: boolean;
  /** Restarts within the current window. */
  attempt: number;
  lastCrashAt: number | null;
  lastExitCode: number | null;
  lastCrashLog: string | null;
  /** Today's log file, or null without a log folder. */
  logFile: string | null;
  vram?: HealthSnapshot;
}

export interface SupervisorOptions {
  /** The install (`findComfyInstall`), or what to find it with. */
  install: ComfyInstall | FindComfyOptions;
  /** Where it serves. Default http://127.0.0.1:8188. */
  url?: string;
  listen?: string;
  /** More ComfyUI flags. */
  flags?: string[];
  disableAutoLaunch?: boolean;
  /** Added over `comfyEnv()` (UTF-8 stdio). */
  env?: NodeJS.ProcessEnv;
  /** Folder for `<prefix>-YYYY-MM-DD.log` and crash dumps. Without it, only the ring, `tee` and `onLine` see output. */
  logDir?: string;
  /** Default "comfy". */
  logPrefix?: string;
  /** Output also goes here as it comes (process.stdout for a terminal). */
  tee?: Writable;
  onLine?: (line: string, stream: "out" | "err") => void;
  /** A PID file kept while the child runs. */
  pidFile?: string;
  priority?: Priority;
  /** How long a start may take to answer. Default 75 000: a cold ComfyUI on an 8 GB card answers at about 31 s. */
  readyTimeoutMs?: number;
  /** Delay before each restart in a window; its length is the cap. Default [1000, 2000, 4000]. */
  restartDelaysMs?: number[];
  /** The window restarts are counted in. Default 60 000. */
  restartWindowMs?: number;
  /** Grace before a forced kill on stop (POSIX; Windows can't ask a console Python to quit). Default 5000. */
  stopGraceMs?: number;
  /** Stands in for child_process.spawn (tests). */
  spawn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
}

/**
 * Events: "status" (SupervisorStatus) on every change, "line" (line, stream) for every output line.
 *
 *     const sup = new ComfySupervisor({ install: { dir: comfyDir }, url, logDir, pidFile, tee: process.stdout });
 *     await sup.start();   // resolves when /system_stats answers
 */
export class ComfySupervisor extends EventEmitter {
  private child: ChildProcess | null = null;
  private tee: LogTee | null = null;
  private state: SupervisorState = "idle";
  private attempts: number[] = [];
  private lastCrashAt: number | null = null;
  private lastExitCode: number | null = null;
  private lastCrashLog: string | null = null;
  private vram: HealthSnapshot | undefined;
  private stopping = false;
  private readyAbort: AbortController | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private startResolver: { resolve: () => void; reject: (e: Error) => void } | null = null;
  private readonly endpoint;

  constructor(private readonly opts: SupervisorOptions) {
    super();
    this.endpoint = comfyEndpoint(opts.url);
  }

  get url(): string {
    return this.endpoint.url;
  }

  status(): SupervisorStatus {
    const pid = this.child?.pid ?? null;
    return {
      state: this.state,
      pid,
      alive: pid !== null && this.child?.exitCode === null && isAlive(pid),
      attempt: this.attempts.length,
      lastCrashAt: this.lastCrashAt,
      lastExitCode: this.lastExitCode,
      lastCrashLog: this.lastCrashLog,
      logFile: this.opts.logDir ? dayLogPath(this.opts.logDir, this.opts.logPrefix) : null,
      vram: this.vram,
    };
  }

  /** The recent output lines. */
  tail(): string[] {
    return this.tee?.tail() ?? [];
  }

  /** Start it; resolves once /system_stats answers. Rejects ComfyServerError ("no-install", "spawn-failed", "not-up", "gave-up", "bad-state"). */
  start(): Promise<void> {
    if (this.state !== "idle" && this.state !== "stopped" && this.state !== "giving-up") {
      return Promise.reject(new ComfyServerError("bad-state", `ComfySupervisor.start() called while ${this.state}.`));
    }
    this.stopping = false;
    this.attempts = [];
    return new Promise<void>((resolve, reject) => {
      this.startResolver = { resolve, reject };
      this.spawnOnce();
    });
  }

  /** Stop it (its whole process tree) and remove the PID file. No restart follows. */
  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.readyAbort?.abort();
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      const killed = child.pid ? await killTree(child.pid, { graceMs: process.platform === "win32" ? 0 : (this.opts.stopGraceMs ?? 5000) }) : false;
      if (killed || child.exitCode !== null) await exited;
    }
    if (this.opts.pidFile) clearComfyPid(this.opts.pidFile);
    const pending = this.startResolver;
    this.startResolver = null;
    pending?.reject(new ComfyServerError("aborted", "ComfyUI was stopped before it was ready."));
    this.transition("stopped");
  }

  /** Stop, clear the restart count, start again. */
  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  private install(): ComfyInstall {
    const i = this.opts.install;
    if ("main" in i && "kind" in i) return i as ComfyInstall;
    const found = findComfyInstall(i as FindComfyOptions);
    if (!found) throw new ComfyServerError("no-install", "No ComfyUI install found (main.py and a Python for it).");
    return found;
  }

  private settle(err?: Error): void {
    const r = this.startResolver;
    this.startResolver = null;
    if (!r) return;
    if (err) r.reject(err);
    else r.resolve();
  }

  private spawnOnce(): void {
    this.transition("starting");
    let child: ChildProcess;
    try {
      const install = this.install();
      const args = [install.main, ...comfyArgs({ port: this.endpoint.port, listen: this.opts.listen ?? this.endpoint.host, disableAutoLaunch: this.opts.disableAutoLaunch, flags: this.opts.flags })];
      child = (this.opts.spawn ?? nodeSpawn)(install.python, args, { cwd: install.dir, env: comfyEnv(this.opts.env), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch (err) {
      this.transition("stopped");
      this.settle(err instanceof ComfyServerError ? err : new ComfyServerError("spawn-failed", `Could not start ComfyUI: ${(err as Error).message}`, { cause: err }));
      return;
    }
    this.child = child;
    const tee = new LogTee({
      dir: this.opts.logDir,
      prefix: this.opts.logPrefix,
      tee: this.opts.tee,
      onLine: (line, from) => {
        this.opts.onLine?.(line, from);
        this.emit("line", line, from);
      },
    });
    this.tee = tee;
    tee.attach(child.stdout, child.stderr);
    child.once("error", (err) => {
      // ENOENT and the like: 'exit' may never come.
      if (this.child === child && child.pid === undefined) {
        this.child = null;
        tee.close();
        this.transition("stopped");
        this.settle(new ComfyServerError("spawn-failed", `Could not start ComfyUI: ${err.message}`, { cause: err }));
      }
    });
    child.once("exit", (code, signal) => this.onExit(child, code, signal));
    if (child.pid) {
      if (this.opts.priority && this.opts.priority !== "normal") setPriority(child.pid, this.opts.priority);
      if (this.opts.pidFile) writeComfyPid(this.opts.pidFile, child.pid, { port: this.endpoint.port });
    }
    const ac = new AbortController();
    this.readyAbort = ac;
    waitComfyReady(this.endpoint.url, { timeoutMs: this.opts.readyTimeoutMs ?? 75_000, signal: ac.signal })
      .then((snap) => {
        if (this.stopping || this.child !== child || child.exitCode !== null) return;
        this.vram = snap;
        this.transition("ready");
        this.settle();
      })
      .catch((err: Error) => {
        if (this.stopping || this.child !== child || child.exitCode !== null) return;
        this.settle(err);
      });
  }

  private onExit(child: ChildProcess, code: number | null, signal: NodeJS.Signals | null): void {
    if (this.child !== child) return;
    this.lastExitCode = code;
    this.readyAbort?.abort();
    if (this.opts.pidFile) clearComfyPid(this.opts.pidFile);
    this.child = null;
    const tee = this.tee;
    this.tee = null;
    if (this.stopping) {
      tee?.close();
      this.transition("stopped");
      return;
    }
    const failed = code !== 0 || signal !== null;
    if (failed) {
      this.lastCrashAt = Date.now();
      if (this.opts.logDir) {
        const path = crashLogPath(this.opts.logDir, this.opts.logPrefix);
        this.lastCrashLog = path;
        const header =
          `# ComfyUI crash dump\n` +
          `# pid=${child.pid ?? "?"} exit=${code ?? "null"} signal=${signal ?? "null"}\n` +
          `# flags=${JSON.stringify(this.opts.flags ?? [])}\n` +
          `# the last lines it wrote:`;
        try {
          tee?.writeCrashDump(path, header);
        } catch {
          // Best effort.
        }
      }
    }
    tee?.close();
    if (!failed) {
      this.transition("stopped");
      this.settle(new ComfyServerError("not-up", "ComfyUI exited (code 0) before it was ready."));
      return;
    }
    const delays = this.opts.restartDelaysMs ?? [1000, 2000, 4000];
    const now = Date.now();
    this.attempts = this.attempts.filter((t) => now - t <= (this.opts.restartWindowMs ?? 60_000));
    if (this.attempts.length >= delays.length) {
      this.transition("giving-up");
      const secs = Math.round((this.opts.restartWindowMs ?? 60_000) / 1000);
      this.settle(new ComfyServerError("gave-up", `ComfyUI keeps crashing: gave up after ${this.attempts.length} restarts in ${secs} s. See ${this.lastCrashLog ?? "its output"}.`));
      return;
    }
    const delay = delays[this.attempts.length] ?? 0;
    this.attempts.push(now);
    this.transition("crashed-retrying");
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (!this.stopping) this.spawnOnce();
    }, delay);
  }

  private transition(state: SupervisorState): void {
    this.state = state;
    this.emit("status", this.status());
  }
}
