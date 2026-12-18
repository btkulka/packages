// @datrapscallion/comfy-client/server: running ComfyUI itself (Node only). Find the install, launch it detached,
// supervise it as a child with capped restarts, keep a PID file, tee its log, check its health and wait until it
// answers, stop and restart it. Every path, port and flag comes from the app. Built on @btkulka/proc-kit.
// This entry has an ESM and a CommonJS build (the rest of comfy-client is ESM only), so CommonJS packages such as
// trellis-client can use it.

export { ComfyServerError, isComfyServerError, type ComfyServerErrorCode } from "./errors.js";
export { comfyInstallAt, comfyInstallSearch, findComfyInstall, type ComfyInstall, type FindComfyOptions } from "./install.js";
export { baseUrl, comfyHealth, isComfyUp, snapshotOf, waitComfyReady, type HealthSnapshot, type ProbeComfyOptions, type WaitReadyOptions } from "./health.js";
export { crashLogPath, dayLogPath, LogTee, type LogTeeOptions } from "./logs.js";
export { clearComfyPid, livePid, readComfyPid, writeComfyPid, type ComfyPid } from "./pidfile.js";
export {
  comfyArgs,
  comfyEndpoint,
  comfyEnv,
  DEFAULT_COMFY_URL,
  ensureComfy,
  launchComfy,
  restartComfy,
  setPriority,
  splitFlags,
  stopComfy,
  type ComfyArgsOptions,
  type ComfyEndpoint,
  type EnsureOptions,
  type EnsureResult,
  type Launched,
  type LaunchOptions,
  type Priority,
  type RestartResult,
  type StopOptions,
  type StopResult,
} from "./launch.js";
export { ComfySupervisor, type SupervisorOptions, type SupervisorState, type SupervisorStatus } from "./supervisor.js";
