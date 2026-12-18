// The ComfyUI PID file (JSON through proc-kit): the server's pid, when it started, who supervises it, and its port.
// The supervisor pid tells "managed by this process" from "started by another process" and "stale leftover".

import { isAlive, readPidFile, removePidFile, writePidFile } from "@btkulka/proc-kit";

export interface ComfyPid {
  pid: number;
  startedAt: string;
  /** The process that started (or supervises) it. */
  supervisorPid: number;
  port?: number;
  /** Whether `pid` runs now. */
  alive: boolean;
  /** Whether the supervisor is still running. */
  supervisorAlive: boolean;
}

export function writeComfyPid(file: string, pid: number, extra: { supervisorPid?: number; port?: number; [key: string]: unknown } = {}): void {
  writePidFile(file, { ...extra, pid, supervisorPid: extra.supervisorPid ?? process.pid });
}

/**
 * The PID file, or null when it's missing or unreadable. Reads orson's older line format too (its supervisor is
 * taken to be the server itself, i.e. not managed here).
 */
export function readComfyPid(file: string): ComfyPid | null {
  const e = readPidFile(file);
  if (!e) return null;
  const supervisorPid = typeof e.supervisorPid === "number" ? e.supervisorPid : e.pid;
  const supervisorAlive = supervisorPid === e.pid ? e.alive : isAlive(supervisorPid);
  return { pid: e.pid, startedAt: e.startedAt, supervisorPid, port: typeof e.port === "number" ? e.port : undefined, alive: e.alive, supervisorAlive };
}

export function clearComfyPid(file: string): void {
  removePidFile(file);
}

/** The pid in `file` when it is alive; a stale file is removed. */
export function livePid(file: string): number | null {
  const e = readComfyPid(file);
  if (!e) return null;
  if (e.alive) return e.pid;
  clearComfyPid(file);
  return null;
}
