// A folder into a .zip with the system's own tool: Info-ZIP's zip on macOS and Linux, bsdtar (tar.exe) on
// Windows 10 and later. The folder goes in under its own name, so the archive opens to one folder. Photos,
// video, audio and archives are stored as they are (compressing them again only costs time); the rest is
// deflated. Each file reports as it goes in, for a progress bar. Large archives are Zip64 on both tools.

import { spawn } from "node:child_process";
import { existsSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, resolve, win32 } from "node:path";
import { lineSplitter } from "./lines.js";

/** Extensions stored without compression by default: they are compressed already. */
export const STORED_EXTENSIONS: readonly string[] = [
  "jpg", "jpeg", "heic", "heif", "png", "gif", "webp", "avif",
  "mp4", "mov", "m4v", "avi", "webm",
  "m4a", "mp3", "aac", "caf", "amr", "opus", "ogg", "flac",
  "zip", "gz", "7z", "rar", "pdf", "pkpass",
];

export interface ZipFolderOptions {
  /** After each file goes in: how many so far (folders aren't counted). */
  onProgress?: (files: number) => void;
  /** Stops it; the unfinished archive is removed and the promise rejects. */
  signal?: AbortSignal;
  /** Extensions to store without compressing, without the dot. Default: `STORED_EXTENSIONS`. Ignored on Windows. */
  store?: readonly string[];
}

export interface ZipFolderResult {
  /** The archive. */
  path: string;
  /** Its size. */
  bytes: number;
  /** Files that went in. */
  files: number;
}

/** The command that zips `name` (a folder in the working folder) into `zipPath`. Pure. */
export function zipCommand(zipPath: string, name: string, store: readonly string[] = STORED_EXTENSIONS, platform: NodeJS.Platform = process.platform): { cmd: string; args: string[] } {
  // Windows' own bsdtar by its full path: a bare tar.exe finds Git's GNU tar first when Git's tools are on PATH,
  // and that one can't write a zip (and reads "C:" as a remote host).
  if (platform === "win32") return { cmd: win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), args: ["-a", "-c", "-v", "--exclude", ".DS_Store", "-f", zipPath, name] };
  const args = ["-r", "-X"];
  if (store.length) args.push("-n", store.map((e) => `.${e.replace(/^\./, "")}`).join(":"));
  args.push(zipPath, name, "-x", "*.DS_Store");
  return { cmd: "zip", args };
}

/** The file a line of the tool's output added, or null (a folder, or not an "adding" line). */
export function zippedFile(line: string, platform: NodeJS.Platform = process.platform): string | null {
  const m = platform === "win32" ? /^a (.+)$/.exec(line.trim()) : /^adding: (.+?) \((?:stored|deflated) \d+%\)$/.exec(line.trim());
  if (!m || m[1]!.endsWith("/")) return null;
  return m[1]!;
}

/**
 * Zip `dir` into `zipPath` (which mustn't exist: zip would add to an old archive). Resolves when it is
 * written; rejects with the tool's complaint, or when `signal` stops it, and leaves no half archive behind.
 *
 * ```ts
 * const { bytes } = await zipFolder("/exports/Jane", "/exports/Jane.zip", { onProgress: (n) => bar(n / total) });
 * ```
 */
export function zipFolder(dir: string, zipPath: string, o: ZipFolderOptions = {}): Promise<ZipFolderResult> {
  const folder = resolve(dir);
  const out = resolve(zipPath);
  return new Promise((done, fail) => {
    if (!existsSync(folder) || !statSync(folder).isDirectory()) return fail(new Error(`zipFolder: ${folder} isn't a folder`));
    if (existsSync(out)) return fail(new Error(`zipFolder: ${out} is already there`));
    if (o.signal?.aborted) return fail(new Error("Stopped."));
    const { cmd, args } = zipCommand(out, basename(folder), o.store);
    const child = spawn(cmd, args, { cwd: dirname(folder), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let files = 0;
    const said: string[] = [];
    // bsdtar lists a folder without the trailing slash zip gives it, so on Windows it takes a look.
    const isFolder = (file: string) => process.platform === "win32" && statSync(join(dirname(folder), file), { throwIfNoEntry: false })?.isDirectory() === true;
    const read = (stream: NodeJS.ReadableStream) => {
      const split = lineSplitter();
      const take = (lines: string[]) => {
        for (const line of lines) {
          const file = zippedFile(line);
          if (file) {
            if (!isFolder(file)) o.onProgress?.(++files);
          } else if (line.trim()) said.push(line.trim());
        }
      };
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => take(split.push(chunk)));
      stream.on("end", () => take(split.end()));
    };
    read(child.stdout!);
    read(child.stderr!);
    const stop = () => child.kill();
    o.signal?.addEventListener("abort", stop, { once: true });
    const clean = () => rmSync(out, { force: true });
    child.on("error", (e) => {
      o.signal?.removeEventListener("abort", stop);
      clean();
      fail(new Error(`${cmd} didn't start: ${e.message}`));
    });
    child.on("close", (code) => {
      o.signal?.removeEventListener("abort", stop);
      if (o.signal?.aborted) {
        clean();
        return fail(new Error("Stopped."));
      }
      if (code !== 0) {
        clean();
        return fail(new Error(said.slice(-3).join(" ") || `${cmd} exited with status ${code}.`));
      }
      done({ path: out, bytes: statSync(out).size, files });
    });
  });
}
