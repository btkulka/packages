import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import type { ChildProcess } from "node:child_process";
import {
  ComfySupervisor,
  comfyArgs,
  comfyEndpoint,
  comfyHealth,
  dayLogPath,
  ensureComfy,
  findComfyInstall,
  isComfyServerError,
  launchComfy,
  LogTee,
  readComfyPid,
  stopComfy,
  waitComfyReady,
  writeComfyPid,
  type SupervisorState,
} from "./index.js";

const tmp = () => mkdtempSync(join(tmpdir(), "comfy-server-"));

/** A folder that looks like a ComfyUI checkout with a venv. */
function fakeInstall(root: string, layout: "venv" | "portable" = "venv"): string {
  const dir = layout === "portable" ? join(root, "ComfyUI") : root;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "main.py"), "");
  const py = layout === "portable" ? join(root, "python_embeded", "python.exe") : join(dir, "venv", "Scripts", "python.exe");
  mkdirSync(join(py, ".."), { recursive: true });
  writeFileSync(py, "");
  return dir;
}

/** A /system_stats that answers (or 503s while `up` is false). */
async function fakeComfy(): Promise<{ url: string; server: Server; setUp: (v: boolean) => void }> {
  let up = true;
  const server = createServer((req, res) => {
    if (req.url === "/system_stats" && up) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ system: { comfyui_version: "0.45.0" }, devices: [{ name: "cuda:0 RTX", vram_total: 8e9, vram_free: 6e9 }] }));
    } else {
      res.writeHead(503);
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server, setUp: (v) => (up = v) };
}

/** A child process stand-in: pid, piped output, exit on demand. */
function fakeChild(pid: number) {
  const c = new EventEmitter() as EventEmitter & { pid: number; exitCode: number | null; signalCode: null; stdout: PassThrough; stderr: PassThrough; unref(): void; exit(code: number): void };
  c.pid = pid;
  c.exitCode = null;
  c.signalCode = null;
  c.stdout = new PassThrough();
  c.stderr = new PassThrough();
  c.unref = () => {};
  c.exit = (code) => {
    c.exitCode = code;
    c.emit("exit", code, null);
  };
  return c;
}

test("findComfyInstall: a venv checkout, a portable build's root, COMFY_DIR from a given env; null otherwise", () => {
  const root = tmp();
  try {
    const venv = fakeInstall(join(root, "a"));
    assert.equal(findComfyInstall({ dir: venv })?.kind, "venv");
    const portable = join(root, "portable");
    fakeInstall(portable, "portable");
    const p = findComfyInstall({ dir: portable });
    assert.equal(p?.kind, "portable");
    assert.equal(p?.dir, join(portable, "ComfyUI"));
    assert.equal(findComfyInstall({ candidates: [join(root, "nope"), venv] })?.dir, venv);
    assert.equal(findComfyInstall({ env: { COMFY_DIR: venv } })?.dir, venv);
    assert.equal(findComfyInstall({ dir: join(root, "nope") }), null);
    assert.equal(findComfyInstall({}), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("comfyEndpoint and comfyArgs: the port from the URL, --listen only off loopback", () => {
  assert.deepEqual(comfyEndpoint("http://127.0.0.1:8190/"), { url: "http://127.0.0.1:8190", host: "127.0.0.1", port: 8190 });
  assert.deepEqual(comfyArgs({ port: 8188, listen: "127.0.0.1" }), ["--port", "8188", "--disable-auto-launch"]);
  assert.deepEqual(comfyArgs({ port: 8188, listen: "0.0.0.0", disableAutoLaunch: false, flags: ["--lowvram"] }), ["--port", "8188", "--listen", "0.0.0.0", "--lowvram"]);
});

test("LogTee: a day's file, the ring, a crash dump", () => {
  const dir = tmp();
  try {
    const now = new Date(2026, 11, 17, 9, 5, 7);
    const lines: string[] = [];
    const t = new LogTee({ dir, prefix: "comfy", ringSize: 2, now: () => now, onLine: (l) => lines.push(l) });
    t.write("one");
    t.write("two");
    t.write("three");
    t.close();
    assert.deepEqual(t.tail(), ["two", "three"]);
    assert.deepEqual(lines, ["one", "two", "three"]);
    assert.equal(t.logFile(), dayLogPath(dir, "comfy", now));
    t.writeCrashDump(join(dir, "crash.log"), "# header");
    assert.equal(readFileSync(join(dir, "crash.log"), "utf8"), "# header\n\ntwo\nthree\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PID file: written with the supervisor and port, read back with liveness", () => {
  const dir = tmp();
  try {
    const file = join(dir, "run", "comfy.pid");
    writeComfyPid(file, process.pid, { port: 8188 });
    const e = readComfyPid(file);
    assert.equal(e?.pid, process.pid);
    assert.equal(e?.supervisorPid, process.pid);
    assert.equal(e?.port, 8188);
    assert.equal(e?.alive, true);
    writeFileSync(file, `${process.pid}\n2026-01-01T00:00:00Z\n`); // orson's old line format
    assert.equal(readComfyPid(file)?.supervisorPid, process.pid);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("health: the snapshot from /system_stats; waitComfyReady gives up with not-up", async () => {
  const c = await fakeComfy();
  try {
    assert.deepEqual(await comfyHealth(c.url), { comfyuiVersion: "0.45.0", vramTotal: 8e9, vramFree: 6e9, device: "cuda:0 RTX" });
    c.setUp(false);
    assert.equal(await comfyHealth(c.url), null);
    await assert.rejects(waitComfyReady(c.url, { timeoutMs: 300, intervalMs: 50 }), (e) => isComfyServerError(e, "not-up"));
  } finally {
    c.server.close();
  }
});

test("ensureComfy: nothing launched when it answers; launchComfy spawns detached with a PID file", async () => {
  const c = await fakeComfy();
  const dir = tmp();
  try {
    const install = findComfyInstall({ dir: fakeInstall(join(dir, "comfy")) })!;
    let spawned = 0;
    const spawn = (() => {
      spawned++;
      return fakeChild(424242) as unknown as ChildProcess;
    }) as never;
    const r = await ensureComfy({ install, url: c.url, spawn });
    assert.equal(r.state, "running");
    assert.equal(spawned, 0);
    const calls: Array<{ cmd: string; args: string[]; opts: { cwd?: string; env?: NodeJS.ProcessEnv; log?: string } }> = [];
    const pidFile = join(dir, "comfy.pid");
    const l = launchComfy({
      install,
      url: "http://127.0.0.1:8199",
      flags: ["--lowvram"],
      log: join(dir, "comfy.log"),
      pidFile,
      spawn: ((cmd: string, args: string[], opts: never) => {
        calls.push({ cmd, args, opts });
        return fakeChild(424242) as unknown as ChildProcess;
      }) as never,
    });
    assert.equal(l.pid, 424242);
    assert.equal(calls[0]!.cmd, install.python);
    assert.deepEqual(calls[0]!.args, [install.main, "--port", "8199", "--disable-auto-launch", "--lowvram"]);
    assert.equal(calls[0]!.opts.cwd, install.dir);
    assert.equal(calls[0]!.opts.env?.PYTHONUTF8, "1");
    assert.equal(readComfyPid(pidFile)?.pid, 424242);
    await assert.rejects(async () => launchComfy({ install: { dir: join(dir, "missing") } }), (e) => isComfyServerError(e, "no-install"));
  } finally {
    c.server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stopComfy: a dead PID file is cleared; nothing on the port means free", async () => {
  const dir = tmp();
  try {
    const pidFile = join(dir, "comfy.pid");
    writeComfyPid(pidFile, 2_000_000_000, { port: 1 });
    const r = await stopComfy({ url: "http://127.0.0.1:1", pidFile });
    assert.deepEqual(r.killed, []);
    assert.equal(existsSync(pidFile), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ComfySupervisor: ready once it answers; a crash restarts it; past the cap it gives up with a crash dump", async () => {
  const c = await fakeComfy();
  const dir = tmp();
  try {
    const install = findComfyInstall({ dir: fakeInstall(join(dir, "comfy")) })!;
    const children: ReturnType<typeof fakeChild>[] = [];
    const states: SupervisorState[] = [];
    const sup = new ComfySupervisor({
      install,
      url: c.url,
      logDir: join(dir, "logs"),
      pidFile: join(dir, "run", "comfy.pid"),
      restartDelaysMs: [0, 0],
      readyTimeoutMs: 2000,
      spawn: (() => {
        const ch = fakeChild(2_000_000_001 + children.length);
        children.push(ch);
        setImmediate(() => ch.stdout.write("To see the GUI go to: …\n"));
        return ch as unknown as ChildProcess;
      }) as never,
    });
    sup.on("status", (s: { state: SupervisorState }) => states.push(s.state));
    await sup.start();
    assert.equal(sup.status().state, "ready");
    assert.equal(readComfyPid(join(dir, "run", "comfy.pid"))?.pid, children[0]!.pid);

    const readyAgain = () => new Promise<void>((r) => sup.once("status", function on(s: { state: SupervisorState }) { if (s.state === "ready") r(); else sup.once("status", on); }));
    for (let i = 0; i < 2; i++) {
      const next = readyAgain();
      children.at(-1)!.exit(1);
      await next;
    }
    assert.equal(children.length, 3);
    children.at(-1)!.exit(1);
    assert.equal(sup.status().state, "giving-up");
    const dumps = readdirSync(join(dir, "logs")).filter((f) => f.includes("crash"));
    assert.ok(dumps.length >= 1);
    assert.ok(states.includes("crashed-retrying"));
    await sup.stop();
    assert.equal(sup.status().state, "stopped");
  } finally {
    c.server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
