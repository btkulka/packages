import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

// Where the local voice lives: what scripts/voice-setup.mjs put there, and how
// to find its programs.

/**
 * Where voice-setup puts whisper.cpp (whisper/, models/) and Piper (piper/, piper-voices/): CLAUDE_KIT_VOICE_DIR,
 * else %LOCALAPPDATA%\claude-kit\voice (~/.claude-kit/voice off Windows).
 */
export function voiceDir(): string {
  if (process.env.CLAUDE_KIT_VOICE_DIR) return process.env.CLAUDE_KIT_VOICE_DIR;
  if (process.platform === "win32") return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "claude-kit", "voice");
  return join(homedir(), ".claude-kit", "voice");
}

export const EXE = process.platform === "win32" ? ".exe" : "";

/** A program under `root`, a few folders down (a release's archive has its own Release/ or piper/). */
export function findUnder(root: string, name: string, depth = 3): string | undefined {
  if (!existsSync(root)) return undefined;
  const here = join(root, name);
  if (existsSync(here)) return here;
  if (depth <= 0) return undefined;
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const found = findUnder(join(root, d.name), name, depth - 1);
    if (found) return found;
  }
  return undefined;
}

/** A program on the PATH by its file name ("whisper-server.exe"): a Mac's brew install puts it there. */
export const onPath = (name: string) => (process.env.PATH ?? "").split(delimiter).some((d) => d && existsSync(join(d, name)));

/** What to run to set it up, for an error that says it isn't. */
export const setupHint = (dir: string) => `Run npm run voice:setup in D:\\source\\packages\\claude-kit (or node node_modules/@btkulka/claude-kit/scripts/voice-setup.mjs) to set it up in ${dir}.`;
