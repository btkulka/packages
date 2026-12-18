// ComfyUI's output, line by line: to a day's log file (a new file when the date changes), an optional live stream
// (a terminal), a listener, and a ring of recent lines written out as a crash dump when it dies.

import { createWriteStream, mkdirSync, writeFileSync, type WriteStream } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** `<dir>/<prefix>-YYYY-MM-DD.log` (local date). */
export function dayLogPath(dir: string, prefix = "comfy", now: Date = new Date()): string {
  return join(dir, `${prefix}-${ymd(now)}.log`);
}

/** `<dir>/<prefix>-crash-YYYY-MM-DD-HHMMSS.log`. */
export function crashLogPath(dir: string, prefix = "comfy", now: Date = new Date()): string {
  return join(dir, `${prefix}-crash-${ymd(now)}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.log`);
}

export interface LogTeeOptions {
  /** Folder for the day's log files. Without it, nothing is written to disk. */
  dir?: string;
  /** File name prefix. Default "comfy". */
  prefix?: string;
  /** Every line is also written here (process.stdout in a terminal). */
  tee?: Writable;
  /** Called with every line. */
  onLine?: (line: string, stream: "out" | "err") => void;
  /** Lines kept for `tail()` and crash dumps. Default 200. */
  ringSize?: number;
  /** For tests. */
  now?: () => Date;
}

export class LogTee {
  private stream: WriteStream | null = null;
  private streamPath: string | null = null;
  private ring: string[] = [];

  constructor(private readonly o: LogTeeOptions = {}) {
    if (o.dir) mkdirSync(o.dir, { recursive: true });
  }

  /** Read both streams line by line. */
  attach(stdout: Readable | null | undefined, stderr: Readable | null | undefined): void {
    if (stdout) createInterface({ input: stdout }).on("line", (l) => this.write(l, "out"));
    if (stderr) createInterface({ input: stderr }).on("line", (l) => this.write(l, "err"));
  }

  /** The current day's log file, or null without a `dir`. */
  logFile(): string | null {
    return this.o.dir ? dayLogPath(this.o.dir, this.o.prefix, this.o.now?.() ?? new Date()) : null;
  }

  /** The recent lines, oldest first. */
  tail(): string[] {
    return this.ring.slice();
  }

  /** Write `header`, a blank line and the recent lines to `path`. */
  writeCrashDump(path: string, header: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, [header, "", ...this.ring].join("\n") + "\n", "utf8");
  }

  close(): void {
    this.stream?.end();
    this.stream = null;
    this.streamPath = null;
  }

  write(line: string, from: "out" | "err" = "out"): void {
    this.ring.push(line);
    const cap = this.o.ringSize ?? 200;
    if (this.ring.length > cap) this.ring.splice(0, this.ring.length - cap);
    this.o.tee?.write(line + "\n");
    this.o.onLine?.(line, from);
    const target = this.logFile();
    if (!target) return;
    if (target !== this.streamPath) {
      this.stream?.end();
      this.stream = createWriteStream(target, { flags: "a" });
      this.stream.on("error", () => {
        // A log that can't be written must not take ComfyUI down with it.
      });
      this.streamPath = target;
    }
    this.stream?.write(line + "\n");
  }
}
