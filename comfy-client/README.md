# @datrapscallion/comfy-client

ComfyUI for Ben's apps, backend only (no UI, no Electron):

- **`.`**: the HTTP + WebSocket client (`ComfyClient`, `getComfyWs`), the `ComfyService` facade, workflow builders (SDXL / Illustrious text-to-image, Qwen edit, Anima), a job queue and request tracing. ESM.
- **`./postprocess`**: image post-processing with `sharp` (an optional peer the app installs). ESM.
- **`./server`**: running ComfyUI itself (Node). ESM and CommonJS.

```json
"dependencies": { "@datrapscallion/comfy-client": "file:../packages/comfy-client" }
```

Build it first (`npm run build` here or in the packages home); apps load `dist/`.

## `./server`: running ComfyUI

Find the install, launch it detached or supervise it as a child, keep a PID file, tee its log, check its health and wait until it answers, stop and restart it. Every path, port and flag is the app's to pass: nothing here knows where ComfyUI lives on Ben's machine. Process work is [`@btkulka/proc-kit`](../proc-kit) (detached spawn, tree kill, port owners, PID files, HTTP waits).

```ts
import { findComfyInstall, ensureComfy, restartComfy, stopComfy, ComfySupervisor, splitFlags } from "@datrapscallion/comfy-client/server";
```

### Find the install

`findComfyInstall({ dir?, python?, candidates?, env?, allowPathPython? })` → `{ dir, main, python, kind } | null`. It tries `dir`, then `env.COMFY_DIR` (with `env.COMFY_PYTHON`) when the app passes an environment, then `candidates`. A folder counts when it holds `main.py` (or `ComfyUI/main.py`: a portable build's root) and a Python: `venv` / `.venv` (Windows or POSIX layout), the portable build's `python_embeded`, or `python` on PATH with `allowPathPython`. `comfyInstallAt(dir)` checks one folder; `comfyInstallSearch` lists what would be tried.

### Detached: launch, ensure, stop, restart

```ts
const opts = {
  install: { dir: comfyDir, env: process.env },        // or a ComfyInstall
  url: "http://127.0.0.1:8188",                         // its port becomes --port
  flags: splitFlags(process.env.COMFY_FLAGS ?? "--fp8_e4m3fn-unet --normalvram --reserve-vram 1.0 --cpu-vae"),
  log: join(comfyDir, "comfyui-dev.log"),
  pidFile: join(runDir, "comfy.pid"),
};
await ensureComfy(opts);                 // nothing when /system_stats answers; else launched, returning at once
await ensureComfy({ ...opts, wait: true });   // …and wait until it answers (75 s; a number for another limit)
await restartComfy(opts);                // stop (PID file, then whatever listens on the port), wait for the port, launch
await stopComfy({ url, pidFile });       // { killed, skipped, free }
```

`launchComfy(opts)` is the bare start: `python main.py --port <port> [--listen <host>] --disable-auto-launch <flags>` in the install folder, detached and unref'd, output appended to `log` (or discarded), stdio forced to UTF-8 (`PYTHONUTF8`, `PYTHONIOENCODING`: custom nodes that log emoji crash under cp1252). `env` adds variables, `replaceEnv` replaces the environment, `priority: "below-normal"` lowers it for a small machine, `listen: "0.0.0.0"` serves the LAN. It throws `ComfyServerError` `no-install` or `spawn-failed`; `restartComfy` throws `port-busy` when the port stays held.

### Supervised: a child kept up

```ts
const sup = new ComfySupervisor({
  install: { dir: comfyDir },
  url: "http://127.0.0.1:8188",
  flags: ["--lowvram"],
  logDir: join(dataDir, "logs"),       // comfy-YYYY-MM-DD.log, comfy-crash-…log
  pidFile: join(dataDir, "run", "comfy.pid"),
  tee: process.stdout,                 // a terminal; or onLine / the "line" event
});
sup.on("status", (s) => {});           // { state, pid, alive, attempt, lastExitCode, lastCrashLog, logFile, vram }
await sup.start();                     // resolves when /system_stats answers (readyTimeoutMs, default 75 s)
await sup.restart(); await sup.stop();
```

States: `idle`, `starting`, `ready`, `crashed-retrying`, `giving-up`, `stopped`. A crash writes a dump of the last output lines (`ringSize` 200) and restarts after `restartDelaysMs` (default 1, 2, 4 s); more restarts than that within `restartWindowMs` (60 s) and it gives up (`start()` rejects `gave-up`). The PID file holds the child's pid, the supervisor's pid and the port, so another process can tell "managed here", "started elsewhere" and "stale" (`readComfyPid`, `livePid`).

### Health

`isComfyUp(url)`, `comfyHealth(url)` → `{ vramTotal, vramFree, device, comfyuiVersion, pythonVersion } | null`, `waitComfyReady(url, { timeoutMs, intervalMs, signal, headers })` (rejects `not-up` or `aborted`). `headers` reach a proxied or rented ComfyUI.

### For trellis-client

trellis-client runs its own dedicated ComfyUI (`src/server.ts`: `serve`, `stopServer`, `serverPid`, `isUp`). Its process part maps onto this entry, which has a CommonJS build for it: `isUp` → `isComfyUp`; the spawn in `serve` → `launchComfy({ install: { dir: comfyDir, python }, url, flags: ["--cache-none", "--lowvram", "--reserve-vram", "1"], env: { OMP_NUM_THREADS, MKL_NUM_THREADS, PYTORCH_CUDA_ALLOC_CONF }, log, pidFile, priority: "below-normal" })` then `waitComfyReady(url, { timeoutMs: 120_000 })`; `serverPid` → `livePid(pidFile)`; `stopServer` → `stopComfy({ url, pidFile, byPort: false })`. Its guards (the one-at-a-time lock, the free-memory floor, refusing while the main ComfyUI is up, `watchMemoryFloor`) stay in trellis-client.

## Tests

`npm test` builds and runs the `./server` tests: install discovery in temp folders, arguments, the log tee, the PID file, health against a local fake `/system_stats`, `ensureComfy` / `launchComfy` with a stand-in spawn, and the supervisor's ready, restart and give-up path. No ComfyUI is started.
