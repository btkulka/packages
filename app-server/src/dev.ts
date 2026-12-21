// app-server-dev: runs an app's server in dev and restarts it when its code changes, as tsx watch does, but
// without derailing what it's doing. tsx watch kills the server on every change (on Windows a kill is abrupt: no
// onClose, a job cut off mid-write). Here a change asks the server to restart (restart.ts): it finishes the job
// it's running and any queued behind it, closes as it does on a signal, and a fresh copy starts.
//
// What's watched is what the server loads (dev-hooks.ts reports every file outside node_modules, linked packages'
// dist/ included), so editing a test, a script or the page's own code doesn't restart it. A server that stops by
// itself (a crash) is started again after a pause that grows to 30 s, or at once when a file changes.

import { fork, type ChildProcess } from "node:child_process";
import { watch, type FSWatcher } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface DevOptions {
  /** The server's entry, relative to `cwd`: "server/main.ts". */
  entry: string;
  /** Its arguments. */
  args?: string[];
  /** The app's folder. Default the current one. */
  cwd?: string;
  /** Node flags before the entry. Default ["--import", "tsx"], so TypeScript runs as under tsx. */
  nodeArgs?: string[];
  /**
   * How long a server that isn't on the restart protocol (not on startApp, or a copy attached to another) gets
   * to exit before it's stopped. One that is on it is waited for, however long its job takes. Default 3000 ms.
   */
  graceMs?: number;
  /** How long a stop waits for the server to close before killing it. Default 10 000 ms. */
  stopMs?: number;
  /** Quiet time after a change, so saving several files is one restart. Default 150 ms. */
  debounceMs?: number;
  /** Where its own lines go. Default the console, as "[dev] …". */
  log?: (line: string) => void;
}

export interface DevRunner {
  /** Stops the server (it closes as on a signal) and the watching. */
  stop(): Promise<void>;
}

type Message = { type?: unknown; url?: unknown; for?: unknown };

const REGISTER = new URL("./dev-register.js", import.meta.url).href;
const MIN_PAUSE = 1000;
const MAX_PAUSE = 30_000;

export function superviseDev(o: DevOptions): DevRunner {
  const cwd = resolve(o.cwd ?? process.cwd());
  const say = o.log ?? ((line: string) => console.log(`[dev] ${line}`));
  const nodeArgs = o.nodeArgs ?? ["--import", "tsx"];
  const graceMs = o.graceMs ?? 3000;
  const key = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);

  const files = new Set<string>();
  const watchers = new Map<string, FSWatcher>();
  let child: ChildProcess | null = null;
  let exited: Promise<void> = Promise.resolve();
  let restarting = false;
  let stopping = false;
  let firstChange: string | null = null;
  let debounce: NodeJS.Timeout | undefined;
  let grace: NodeJS.Timeout | undefined;
  let retry: NodeJS.Timeout | undefined;
  let pause = MIN_PAUSE;
  let startedAt = 0;
  /** The running copy answers restarts (it said hello). */
  let answers = false;

  function track(url: string): void {
    let path: string;
    try {
      path = fileURLToPath(url);
    } catch {
      return;
    }
    files.add(key(path));
    const dir = dirname(path);
    if (watchers.has(key(dir))) return;
    try {
      const w = watch(dir, (_event, name) => {
        if (!name) return;
        const full = resolve(dir, name.toString());
        if (files.has(key(full))) changed(full);
      });
      w.on("error", () => {
        w.close();
        watchers.delete(key(dir));
      });
      watchers.set(key(dir), w);
    } catch {
      /* a folder that went away */
    }
  }

  function changed(file: string): void {
    if (stopping) return;
    firstChange ??= file;
    clearTimeout(debounce);
    debounce = setTimeout(restart, o.debounceMs ?? 150);
  }

  function restart(): void {
    const what = firstChange ? relative(cwd, firstChange) : "a file";
    firstChange = null;
    if (!child) {
      clearTimeout(retry);
      say(`${what} changed: starting the server`);
      start();
      return;
    }
    // Already on its way down: the copy that comes next loads whatever has changed since.
    if (restarting) return;
    restarting = true;
    say(`${what} changed: restarting the server`);
    const c = child;
    try {
      c.send({ type: "app-server:restart" });
    } catch {
      c.kill();
      return;
    }
    if (!answers)
      grace = setTimeout(() => {
        say("the server didn't stop: stopping it");
        c.kill();
      }, graceMs);
  }

  function start(): void {
    // The new copy says what it loads.
    files.clear();
    answers = false;
    startedAt = Date.now();
    const c = fork(resolve(cwd, o.entry), o.args ?? [], {
      cwd,
      execArgv: [...nodeArgs, "--import", REGISTER],
      stdio: ["inherit", "inherit", "inherit", "ipc"],
      env: { ...process.env, APP_SERVER_DEV: "1" },
    });
    child = c;
    c.on("message", (m: Message) => {
      if (!m || typeof m !== "object") return;
      if (m.type === "app-server:dep" && typeof m.url === "string") track(m.url);
      else if (m.type === "app-server:hello") answers = true;
      else if (m.type === "app-server:waiting") {
        clearTimeout(grace);
        say(`the restart waits for: ${String(m.for)}`);
      } else if (m.type === "app-server:restarting") clearTimeout(grace);
    });
    exited = new Promise((done) =>
      c.once("exit", (code, signal) => {
        clearTimeout(grace);
        if (child === c) child = null;
        done();
        if (stopping) return;
        if (restarting) {
          restarting = false;
          pause = MIN_PAUSE;
          start();
          return;
        }
        if (Date.now() - startedAt > 60_000) pause = MIN_PAUSE;
        say(`the server stopped (${signal ?? `exit ${code}`}): starting it again in ${Math.round(pause / 1000)} s, or when a file changes`);
        retry = setTimeout(() => {
          retry = undefined;
          if (!child && !stopping) start();
        }, pause);
        pause = Math.min(pause * 2, MAX_PAUSE);
      }),
    );
  }

  start();

  return {
    async stop() {
      if (stopping) return exited;
      stopping = true;
      clearTimeout(debounce);
      clearTimeout(retry);
      for (const w of watchers.values()) w.close();
      watchers.clear();
      const c = child;
      if (!c) return;
      try {
        c.send({ type: "app-server:stop" });
      } catch {
        c.kill();
      }
      const t = setTimeout(() => c.kill(), o.stopMs ?? 10_000);
      await exited;
      clearTimeout(t);
    },
  };
}
