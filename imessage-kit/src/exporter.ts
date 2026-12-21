// Running imessage-exporter (https://github.com/ReagentX/imessage-exporter), the export engine.
// Nothing of it is reimplemented here: this finds the tool, builds its arguments, runs it, and
// says what came out. Written against version 5.0.1 (`brew install imessage-exporter`).

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { accessHint, isPermissionError } from "@btkulka/macos-contacts";
import { findExecutable } from "@btkulka/proc-kit";
import type { SqliteDriver } from "@btkulka/sqlite-store";
import { chatDbPath, messagesRoot } from "./access.js";
import { sliceChatDb } from "./slice.js";

export const EXPORTER = "imessage-exporter";

/** The tool's path: on PATH, else where Homebrew and cargo put it. `null` when it isn't installed. */
export function findExporter(): string | null {
  return findExecutable(EXPORTER, { extraDirs: ["/opt/homebrew/bin", "/usr/local/bin", join(homedir(), ".cargo", "bin")] });
}

/** The installed version ("5.0.1"), from `-V`'s "iMessage Exporter 5.0.1"; `null` when it isn't installed or won't say. */
export function exporterVersion(bin: string | null = findExporter()): Promise<string | null> {
  return new Promise((resolve) => {
    if (!bin) return resolve(null);
    execFile(bin, ["-V"], { timeout: 10_000 }, (error, stdout) => resolve(error ? null : (/(\d+\.\d+(?:\.\d+)?)/.exec(String(stdout))?.[1] ?? null)));
  });
}

export interface ExporterOptions {
  /** `-f`: the transcripts' format. */
  format: "txt" | "html";
  /** `-o`: the export folder. Give every run a new one (`exportFolder`): the tool refuses a folder that holds an earlier export. */
  output: string;
  /**
   * `-c`: what to do with attachments. `clone` copies them as they are, `basic` also converts
   * HEIC to JPEG, `full` also CAF and MOV to MP4 (video needs ffmpeg), `disabled` copies nothing
   * and transcripts name the original files. Default: the tool's own, `disabled`.
   */
  attachments?: "clone" | "basic" | "full" | "disabled";
  /** `-p`: the database. Default: this Mac's chat.db. */
  database?: string;
  /** `-r`: where attachment paths point into, in place of ~/Library/Messages. */
  attachmentRoot?: string;
  /** `-a`: the platform the database came from. Default: the tool works it out. */
  platform?: "macOS" | "iOS";
  /** `-s`: YYYY-MM-DD; messages sent on or after this date. */
  start?: string;
  /** `-e`: YYYY-MM-DD; messages sent before this date. */
  end?: string;
  /** `-m`: the name on Ben's own messages, in place of "Me". Not with `useCallerId`. */
  me?: string;
  /** `-i`: Ben's caller ID on his own messages, in place of "Me". Not with `me`. */
  useCallerId?: boolean;
  /**
   * `-t`: names, numbers or emails. Every conversation with any one of them in it is exported,
   * group chats included, so this can't export one conversation alone (`runExporterOnChats` does).
   */
  filter?: readonly string[];
  /** `-n`: a Contacts store to take names from; the tool finds the Mac's own otherwise. */
  contacts?: string;
  /** `--use-message-times`: stamp the files with their messages' dates. */
  useMessageTimes?: boolean;
  /** `-b`: export even when the tool reckons the disk is too full. */
  ignoreDiskWarning?: boolean;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The tool's arguments for an export. Pure; throws on options the tool would refuse.
 * `progressBar` keeps the tool's bar (`runExporter` asks for it when it runs the tool in a terminal of its own).
 */
export function exporterArgs(options: ExporterOptions, { progressBar = false }: { progressBar?: boolean } = {}): string[] {
  if (options.format !== "txt" && options.format !== "html") throw new Error(`format must be "txt" or "html", got ${JSON.stringify(options.format)}`);
  if (!options.output) throw new Error("output: the export folder is required");
  if (options.me && options.useCallerId) throw new Error("me and useCallerId can't both be set: the tool takes one name for the owner");
  for (const [name, day] of [["start", options.start], ["end", options.end]] as const) {
    if (day !== undefined && !DAY.test(day)) throw new Error(`${name} must be YYYY-MM-DD, got ${JSON.stringify(day)}`);
  }
  const filter = (options.filter ?? []).map((f) => f.trim()).filter(Boolean);
  const comma = filter.find((f) => f.includes(","));
  if (comma) throw new Error(`a filter entry can't contain a comma (the tool splits on them): ${JSON.stringify(comma)}`);

  const args = ["-f", options.format];
  if (options.attachments) args.push("-c", options.attachments);
  if (options.database) args.push("-p", options.database);
  if (options.attachmentRoot) args.push("-r", options.attachmentRoot);
  if (options.platform) args.push("-a", options.platform);
  args.push("-o", options.output);
  if (options.start) args.push("-s", options.start);
  if (options.end) args.push("-e", options.end);
  if (options.me) args.push("-m", options.me);
  if (options.useCallerId) args.push("-i");
  if (filter.length) args.push("-t", filter.join(","));
  if (options.contacts) args.push("-n", options.contacts);
  // The bar is for a terminal; through a pipe its redraws would arrive as lines.
  if (!progressBar) args.push("--no-progress");
  if (options.useMessageTimes) args.push("--use-message-times");
  if (options.ignoreDiskWarning) args.push("-b");
  return args;
}

/**
 * A new, empty folder for one run under `root`, named for the moment (and `label`):
 * `2026-12-18-143005-jane-doe`. The tool is never pointed at a folder with an earlier export in it.
 */
export function exportFolder(root: string, label = ""): string {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const slug = label
    .normalize("NFKD")
    .replace(/[^\w]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 48);
  const base = join(root, slug ? `${stamp}-${slug}` : stamp);
  let dir = base;
  for (let n = 2; existsSync(dir); n++) dir = `${base}-${n}`;
  mkdirSync(dir, { recursive: true });
  return dir;
}

export interface ExportResult {
  /** It exited cleanly and said "Done!". */
  ok: boolean;
  /** The exit status; `null` when it never started or was stopped by a signal. */
  code: number | null;
  /** Why not, in words for the page. */
  error?: string;
  /** The failure is macOS refusing access to the database (Full Disk Access). */
  denied?: boolean;
  /** The transcripts written, by file name: "+15125550101.txt", "Trip Crew - 3.txt", "orphaned.txt". */
  files: string[];
  /** The size of everything in the export folder, attachments included. */
  bytes: number;
}

/** How far the tool has got writing messages: its own count, from its progress bar. */
export interface ExportProgress {
  /** Messages written so far. */
  done: number;
  /** Messages it will write. */
  total: number;
}

export interface RunExporterOptions {
  /** Each line the tool prints, stderr (its progress: "Building cache...", "[1/5] Caching chats...") and stdout ("Done!"). */
  onLine?: (line: string) => void;
  /**
   * Each redraw of the tool's progress bar, from the start of the writing to its end (the caching before
   * it has only its lines). The bar only draws in a terminal, so with this the tool runs under
   * `/usr/bin/script`, in a terminal of its own; where that isn't there it runs as usual and this isn't called.
   */
  onProgress?: (progress: ExportProgress) => void;
  /** Stops the run. */
  signal?: AbortSignal;
  /** The tool's path. Default: `findExporter()`. */
  bin?: string;
}

export interface ExportRun {
  /** The process, or `null` when the tool isn't installed or its options were refused. */
  child: ChildProcess | null;
  /** Never rejects. */
  done: Promise<ExportResult>;
}

function folderSize(dir: string): number {
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) bytes += folderSize(path);
    else if (entry.isFile()) bytes += statSync(path).size;
  }
  return bytes;
}

/** What a run left in its folder. */
function written(dir: string): { files: string[]; bytes: number } {
  try {
    const files = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort();
    return { files, bytes: folderSize(dir) };
  } catch {
    return { files: [], bytes: 0 };
  }
}

// The tool reports its progress on stderr, where its complaints go too.
const PROGRESS = /^(?:Building cache|\[\d+\/\d+\]|Cache built|Estimated export size|Exporting to)/;
// A redraw of its bar, once the terminal's colours are gone: "[12s] [####>   ] 12,345/33,325 (1.0k/s, ETA: 21s)".
const BAR = /^\[[^\]]*\]\s+\[[^\]]*\]\s+([\d,]+)\/([\d,]+)\b/;
const SCRIPT = "/usr/bin/script";

/** A terminal's line as text: backspaces applied, colour codes and other control characters gone. */
function plain(line: string): string {
  let text = line;
  while (/[^\x08]\x08/.test(text)) text = text.replace(/[^\x08]\x08/g, "");
  return text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/[\x00-\x1f\x7f]/g, "");
}

/** The bar's count from a line, or null. */
export function barProgress(line: string): ExportProgress | null {
  const m = BAR.exec(plain(line).trim());
  return m ? { done: Number(m[1]!.replace(/,/g, "")), total: Number(m[2]!.replace(/,/g, "")) } : null;
}

const failed = (error: string): ExportRun => ({ child: null, done: Promise.resolve({ ok: false, code: null, error, files: [], bytes: 0 }) });

/**
 * Run an export. `done` settles when the tool exits and never rejects: a run that didn't end
 * with a clean exit and "Done!" is `ok: false` with the reason. Without Full Disk Access the
 * tool prints "Unable to access `…/chat.db`: Operation not permitted" and exits 1 having written
 * nothing; that comes back as `denied`.
 *
 * ```ts
 * const { done } = runExporter({ format: "txt", output: exportFolder(root), filter: ["+15125550101"] }, { onLine: console.log });
 * const { ok, files, error } = await done;
 * ```
 */
export function runExporter(options: ExporterOptions, run: RunExporterOptions = {}): ExportRun {
  const bin = run.bin ?? findExporter();
  if (!bin) return failed("imessage-exporter isn't installed: brew install imessage-exporter");
  // In a terminal of its own (script(1), macOS's form) the tool draws its bar; stdout and stderr arrive as one.
  const terminal = !!run.onProgress && process.platform === "darwin" && existsSync(SCRIPT);
  let args: string[];
  try {
    args = exporterArgs(options, { progressBar: terminal });
  } catch (e) {
    return failed(e instanceof Error ? e.message : String(e));
  }

  const spawnOptions = { stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"], ...(run.signal ? { signal: run.signal } : {}) };
  const child = terminal ? spawn(SCRIPT, ["-q", "/dev/null", bin, ...args], spawnOptions) : spawn(bin, args, spawnOptions);
  const done = new Promise<ExportResult>((resolve) => {
    let finished = false;
    let denied = false;
    const complaints: string[] = [];
    const lines = (stream: NodeJS.ReadableStream | null, isError: boolean) => {
      let rest = "";
      const take = (line: string) => {
        const text = terminal ? plain(line).trim() : line.trim();
        if (!text) return;
        if (terminal) {
          const bar = barProgress(text);
          if (bar) return run.onProgress?.(bar);
        }
        if (text.startsWith("Done!")) finished = true;
        if (isPermissionError(text) || /full disk access/i.test(text)) denied = true;
        if ((isError || terminal) && !PROGRESS.test(text) && !text.startsWith("Done!")) complaints.push(text);
        run.onLine?.(text);
      };
      stream?.setEncoding("utf8");
      stream?.on("data", (chunk: string) => {
        const parts = (rest + chunk).split(/\r\n|\n|\r/);
        rest = parts.pop() ?? "";
        parts.forEach(take);
      });
      stream?.on("end", () => take(rest));
    };
    lines(child.stdout, false);
    lines(child.stderr, true);

    let settled = false;
    const settle = (result: Omit<ExportResult, "files" | "bytes">) => {
      if (settled) return;
      settled = true;
      resolve({ ...result, ...written(options.output) });
    };
    child.on("error", (e) => settle({ ok: false, code: null, error: run.signal?.aborted ? "The export was stopped." : e.message }));
    child.on("close", (code) => {
      if (code === 0 && finished && !denied) return settle({ ok: true, code });
      const error = denied
        ? accessHint("Messages")
        : run.signal?.aborted
          ? "The export was stopped."
          : complaints.join(" ") || (code === 0 ? "imessage-exporter ended without finishing the export." : `imessage-exporter exited with status ${code}.`);
      settle({ ok: false, code, error, ...(denied ? { denied } : {}) });
    });
  });
  return { child, done };
}

export interface ChatsExportOptions extends Omit<ExporterOptions, "database" | "platform" | "filter"> {
  /** The database to cut the chats from. Default: this Mac's chat.db. */
  source?: string;
}

/**
 * Export exactly these chats (a conversation's `chatIds`) and nothing else. The tool's own
 * filter (`-t`) takes a person, and brings their group chats along; so this cuts a copy of
 * chat.db that holds only these chats (`sliceChatDb`), points the tool at it, and deletes it
 * afterwards. Attachments still resolve: the slice keeps their ~/Library/Messages paths, read
 * against `attachmentRoot` (default ~/Library/Messages).
 */
export function runExporterOnChats(driver: SqliteDriver, chatIds: readonly number[], options: ChatsExportOptions, run: RunExporterOptions = {}): ExportRun {
  const { source = chatDbPath(), ...rest } = options;
  let work: string;
  try {
    work = mkdtempSync(join(tmpdir(), "imessage-kit-"));
  } catch (e) {
    return failed(e instanceof Error ? e.message : String(e));
  }
  const clean = () => {
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // a slice left in the temp folder is the system's to clear
    }
  };
  try {
    const slice = join(work, "chat.db");
    sliceChatDb(driver, source, slice, chatIds);
    const started = runExporter({ ...rest, database: slice, platform: "macOS", attachmentRoot: rest.attachmentRoot ?? messagesRoot() }, run);
    return { child: started.child, done: started.done.finally(clean) };
  } catch (e) {
    clean();
    const denied = isPermissionError(e);
    const error = denied ? accessHint("Messages") : e instanceof Error ? e.message : String(e);
    return { child: null, done: Promise.resolve({ ok: false, code: null, error, ...(denied ? { denied } : {}), files: [], bytes: 0 }) };
  }
}
