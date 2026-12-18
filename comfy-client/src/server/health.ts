// Is ComfyUI answering? GET /system_stats, once or until it does, with the VRAM it reports.

import { probeHttp, waitForHttp } from "@btkulka/proc-kit";
import { ComfyServerError } from "./errors.js";

export interface HealthSnapshot {
  /** Bytes. */
  vramTotal?: number;
  vramFree?: number;
  /** The first device's name ("cuda:0 NVIDIA GeForce RTX 3070 : cudaMallocAsync"). */
  device?: string;
  comfyuiVersion?: string;
  pythonVersion?: string;
}

/** `http://host:port` without a trailing slash. */
export const baseUrl = (url: string): string => url.replace(/\/+$/, "");

/** The snapshot from a /system_stats body. */
export function snapshotOf(data: unknown): HealthSnapshot {
  if (!data || typeof data !== "object") return {};
  const d = data as { devices?: unknown; system?: { comfyui_version?: unknown; python_version?: unknown } };
  const out: HealthSnapshot = {};
  if (typeof d.system?.comfyui_version === "string") out.comfyuiVersion = d.system.comfyui_version;
  if (typeof d.system?.python_version === "string") out.pythonVersion = d.system.python_version;
  const dev = Array.isArray(d.devices) ? (d.devices[0] as Record<string, unknown> | undefined) : undefined;
  if (dev) {
    const total = Number(dev.vram_total);
    const free = Number(dev.vram_free);
    if (Number.isFinite(total)) out.vramTotal = total;
    if (Number.isFinite(free)) out.vramFree = free;
    if (typeof dev.name === "string") out.device = dev.name;
  }
  return out;
}

export interface ProbeComfyOptions {
  /** Default 1500. */
  timeoutMs?: number;
  /** Sent with the request (a token for a remote or proxied ComfyUI). */
  headers?: Record<string, string>;
}

/** True when /system_stats answers 2xx. Never throws. */
export function isComfyUp(url: string, o: ProbeComfyOptions = {}): Promise<boolean> {
  return probeHttp(`${baseUrl(url)}/system_stats`, { timeoutMs: o.timeoutMs ?? 1500, headers: o.headers });
}

/** The /system_stats snapshot, or null when ComfyUI isn't answering. */
export async function comfyHealth(url: string, o: ProbeComfyOptions = {}): Promise<HealthSnapshot | null> {
  let snap: HealthSnapshot | null = null;
  const up = await probeHttp(`${baseUrl(url)}/system_stats`, {
    timeoutMs: o.timeoutMs ?? 1500,
    headers: o.headers,
    accept: async (res) => {
      if (!res.ok) return false;
      snap = snapshotOf(await res.json().catch(() => null));
      return true;
    },
  });
  return up ? (snap ?? {}) : null;
}

export interface WaitReadyOptions extends ProbeComfyOptions {
  /** Give up after this long. Default 75 000: a cold ComfyUI on an 8 GB card answers at about 31 s. */
  timeoutMs?: number;
  /** Between checks. Default 500. */
  intervalMs?: number;
  /** Per request. Default 2000. */
  requestTimeoutMs?: number;
  /** Stop waiting (rejects with code "aborted"): when the child you're waiting on exits, say. */
  signal?: AbortSignal;
}

/** Wait until /system_stats answers; resolves with its snapshot. Rejects ComfyServerError "not-up" or "aborted". */
export async function waitComfyReady(url: string, o: WaitReadyOptions = {}): Promise<HealthSnapshot> {
  const timeoutMs = o.timeoutMs ?? 75_000;
  let snap: HealthSnapshot = {};
  const ready = await waitForHttp(`${baseUrl(url)}/system_stats`, {
    timeoutMs,
    intervalMs: o.intervalMs ?? 500,
    requestTimeoutMs: o.requestTimeoutMs ?? 2000,
    headers: o.headers,
    signal: o.signal,
    accept: async (res) => {
      if (!res.ok) return false;
      snap = snapshotOf(await res.json().catch(() => null));
      return true;
    },
  });
  if (ready) return snap;
  if (o.signal?.aborted) throw new ComfyServerError("aborted", `Stopped waiting for ComfyUI at ${baseUrl(url)}.`);
  throw new ComfyServerError("not-up", `ComfyUI did not answer ${baseUrl(url)}/system_stats within ${Math.round(timeoutMs / 1000)} s.`);
}
