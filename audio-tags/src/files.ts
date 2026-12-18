import { promises as fs } from "node:fs";
import * as path from "node:path";

/** The audio extensions a library scan looks for, lower case with the dot. */
export const AUDIO_EXTS: ReadonlySet<string> = new Set([".aif", ".aiff", ".wav", ".mp3", ".m4a", ".flac"]);

export interface WalkOptions {
  /** Extensions to keep (lower case, with the dot). Default AUDIO_EXTS. */
  extensions?: ReadonlySet<string>;
  /** Called when a folder cannot be read. Default: one line on stderr. Never swallowed silently. */
  onError?: (dir: string, err: NodeJS.ErrnoException) => void;
}

/**
 * Every audio file under `root`, recursively, as absolute paths. Dot-files and
 * dot-folders are skipped, symlinks are not followed. A folder that cannot be read is
 * reported (onError, else stderr) so a flaky USB volume does not make missing files
 * look present.
 */
export async function walkAudioFiles(root: string, { extensions = AUDIO_EXTS, onError }: WalkOptions = {}): Promise<string[]> {
  const out: string[] = [];
  async function rec(dir: string): Promise<void> {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (onError) onError(dir, e);
      else process.stderr.write(`[walkAudioFiles] readdir failed: ${dir} (${e.code || e.message})\n`);
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await rec(p);
      else if (e.isFile() && extensions.has(path.extname(e.name).toLowerCase())) out.push(p);
    }
  }
  await rec(path.resolve(root));
  return out;
}

/** Whether a path has one of the audio extensions. */
export function isAudioPath(p: string, extensions: ReadonlySet<string> = AUDIO_EXTS): boolean {
  return extensions.has(path.extname(p).toLowerCase());
}
