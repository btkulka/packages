/**
 * - "no-install": no main.py, or no Python for it;
 * - "spawn-failed": the process couldn't be started;
 * - "not-up": it started but /system_stats didn't answer in time (or it exited first);
 * - "port-busy": something else still holds the port after a stop;
 * - "gave-up": the supervisor hit its restart cap;
 * - "bad-state": a call that doesn't fit the supervisor's state (start while running);
 * - "aborted": the caller stopped the wait.
 */
export type ComfyServerErrorCode = "no-install" | "spawn-failed" | "not-up" | "port-busy" | "gave-up" | "bad-state" | "aborted";

export class ComfyServerError extends Error {
  readonly code: ComfyServerErrorCode;
  constructor(code: ComfyServerErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ComfyServerError";
    this.code = code;
  }
}

export function isComfyServerError(err: unknown, code?: ComfyServerErrorCode): err is ComfyServerError {
  return err instanceof ComfyServerError && (code === undefined || err.code === code);
}
