// Running Syncthing's CLI, winget, Homebrew and schtasks and reading what they print. proc-kit runs commands only
// inside itself (its `run` isn't exported), so this is the one small runner here; tests pass their own.

import { execFile } from "node:child_process";

export interface RunResult {
  ok: boolean;
  /** Exit code; null when it couldn't start or the timeout killed it. */
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs a program with arguments (no shell) and collects its output. Never throws. */
export type Runner = (file: string, args: string[], options?: { timeoutMs?: number }) => Promise<RunResult>;

export const defaultRunner: Runner = (file, args, options = {}) =>
  new Promise((resolve) => {
    execFile(file, args, { encoding: "utf8", windowsHide: true, timeout: options.timeoutMs ?? 15_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const e = err as (NodeJS.ErrnoException & { code?: number | string }) | null;
      resolve({
        ok: !e,
        code: !e ? 0 : typeof e.code === "number" ? e.code : null,
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? "") || (e ? e.message : ""),
      });
    });
  });

/** The last line of a program's output that says anything: what an error message quotes. */
export const lastLine = (r: RunResult): string =>
  (r.stderr || r.stdout)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .at(-1) ?? `exit code ${r.code ?? "?"}`;
