import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir, availableParallelism } from "node:os";
import { join } from "node:path";
import type { HostVoice } from "../host/host.js";

// @btkulka/claude-kit/voice: a ChatHost's voice, on this machine and free.
// whisperCpp() is speech to text with whisper.cpp: a whisper-server kept up
// while it's used (the model loaded, on the GPU in a CUDA build), or
// whisper-cli for each clip. scripts/voice-setup.mjs puts whisper.cpp and a
// model in voiceDir(). Replies are read aloud by the screens with the
// browser's voices unless the app adds a speak() of its own.
//
//   new ChatHost({ …, voice: whisperCpp({ prompt: "Benhäus, Claude Code, NHI" }) })

/** Where voice-setup puts whisper.cpp (whisper/) and its models (models/): CLAUDE_KIT_VOICE_DIR, else %LOCALAPPDATA%\claude-kit\voice (~/.claude-kit/voice off Windows). */
export function voiceDir(): string {
  if (process.env.CLAUDE_KIT_VOICE_DIR) return process.env.CLAUDE_KIT_VOICE_DIR;
  if (process.platform === "win32") return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "claude-kit", "voice");
  return join(homedir(), ".claude-kit", "voice");
}

export interface WhisperOptions {
  /** Where whisper.cpp and its models are: voiceDir(). */
  dir?: string;
  /** whisper-server or whisper-cli: found under dir/whisper (else on the PATH) when left out. */
  bin?: string;
  /** A ggml model file: the best in dir/models when left out (large-v3-turbo, large, medium, small, base, tiny). */
  model?: string;
  /** What's spoken: "en" (default), another code, or "auto". */
  language?: string;
  /** Words to expect (names, jargon), as whisper's prompt: "Benhäus, Claude Code, NHI". Read for each clip. */
  prompt?: string | (() => string);
  /** CPU threads: half the machine's, at most 8. */
  threads?: number;
  /** Keep a whisper-server up between clips, its model loaded (true); false runs whisper-cli for each. */
  server?: boolean;
  /** A server with nothing to do this long stops: 10 minutes. It starts again with the next clip. */
  idleMs?: number;
  /** whisper.cpp's own output, for a log. */
  log?: (line: string) => void;
}

const EXE = process.platform === "win32" ? ".exe" : "";
const MODEL_ORDER = ["large-v3-turbo", "large-v3", "large", "medium", "small", "base", "tiny"];

/** A program under `root`, a few folders down (a release's zip has its own Release/ or bin/). */
function findUnder(root: string, name: string, depth = 3): string | undefined {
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

/** The best model in a folder: the biggest family there, its fullest file (q5 under the plain one is fine either way). */
export function bestModel(dir: string): string | undefined {
  if (!existsSync(dir)) return undefined;
  const files = readdirSync(dir).filter((f) => /^ggml-.+\.bin$/.test(f) && !/encoder|silero|vad/i.test(f));
  const rank = (f: string) => {
    const i = MODEL_ORDER.findIndex((m) => f.startsWith(`ggml-${m}`));
    return i < 0 ? MODEL_ORDER.length : i;
  };
  files.sort((a, b) => rank(a) - rank(b) || statSync(join(dir, b)).size - statSync(join(dir, a)).size);
  return files[0] && join(dir, files[0]);
}

/** What whisper hears in silence or noise and writes anyway: [BLANK_AUDIO], (music), a video's sign-off. */
export function cleanTranscript(text: string): string {
  const t = text
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\((?:[^)]*\b(?:silence|music|applause|laugh\w*|inaudible|noise|blank audio)\b[^)]*)\)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /^(thanks? (?:you )?for watching[.!]*|subtitles by .*|you)$/i.test(t) ? "" : t;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => (a && typeof a === "object" ? resolve(a.port) : reject(new Error("No free port."))));
    });
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Speech to text with whisper.cpp, as a ChatHost's `voice` (add a `speak` of your own beside it for the host to
 * read replies aloud). The screens send 16 kHz mono WAV, which whisper reads as it is.
 */
export function whisperCpp(o: WhisperOptions = {}): HostVoice & { transcribe: NonNullable<HostVoice["transcribe"]>; dispose(): void; warm(): Promise<void> } {
  const dir = o.dir ?? voiceDir();
  const language = o.language ?? "en";
  const threads = o.threads ?? Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2)));
  const useServer = o.server ?? true;
  const idleMs = o.idleMs ?? 10 * 60_000;
  const log = o.log ?? (() => undefined);
  const prompt = () => (typeof o.prompt === "function" ? o.prompt() : o.prompt)?.trim() || undefined;

  const setupHint = `Run node "${join("node_modules", "@btkulka", "claude-kit", "scripts", "voice-setup.mjs")}" (or npm run voice:setup in claude-kit) to set it up in ${dir}.`;
  const program = (name: "whisper-server" | "whisper-cli") => (o.bin && o.bin.includes(name) ? o.bin : (findUnder(join(dir, "whisper"), name + EXE) ?? (o.bin ? undefined : name + EXE)));
  const model = () => {
    const m = o.model ?? bestModel(join(dir, "models"));
    if (!m || !existsSync(m)) throw new Error(`There's no whisper model${o.model ? ` at ${o.model}` : ` in ${join(dir, "models")}`}. ${setupHint}`);
    return m;
  };

  /* ---------------------------------------------------------------- server */

  let proc: ChildProcess | undefined;
  let up: Promise<string> | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let busy = 0;

  const stop = () => {
    clearTimeout(idle);
    idle = undefined;
    const p = proc;
    proc = undefined;
    up = undefined;
    if (p && p.exitCode === null) p.kill();
  };

  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => (busy ? touch() : stop()), idleMs);
    idle.unref?.();
  };

  /** The server's address, once it's up and its model is loaded. */
  const server = (): Promise<string> => {
    if (up) return up;
    const bin = program("whisper-server");
    if (!bin) throw new Error(`whisper-server isn't in ${join(dir, "whisper")}. ${setupHint}`);
    const m = model();
    const p: Promise<string> = (async () => {
      const port = await freePort();
      const args = ["-m", m, "--host", "127.0.0.1", "--port", String(port), "-t", String(threads), "-l", language];
      log(`whisper-server ${args.join(" ")}`);
      const child = spawn(bin, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      proc = child;
      let tail = "";
      const take = (d: Buffer) => {
        const s = d.toString();
        tail = (tail + s).slice(-2000);
        for (const line of s.split(/\r?\n/)) if (line.trim()) log(line);
      };
      child.stdout?.on("data", take);
      child.stderr?.on("data", take);
      const exited = new Promise<never>((_, reject) => {
        child.once("error", (e) => reject(new Error((e as NodeJS.ErrnoException).code === "ENOENT" ? `whisper-server isn't installed. ${setupHint}` : e.message)));
        child.once("exit", (code) => reject(new Error(`whisper-server stopped (${code}): ${tail.trim().split(/\r?\n/).slice(-3).join(" ")}`)));
      });
      child.once("exit", () => {
        if (proc === child) {
          proc = undefined;
          up = undefined;
        }
      });
      const url = `http://127.0.0.1:${port}`;
      // Up once it answers (a big model takes a few seconds to load).
      const ready = (async () => {
        for (let i = 0; i < 240; i++) {
          await sleep(250);
          const ok = await fetch(`${url}/health`).then((r) => r.ok, () => false);
          if (ok) return url;
        }
        throw new Error("whisper-server didn't come up in a minute.");
      })();
      return Promise.race([ready, exited]);
    })();
    up = p;
    p.catch(() => {
      if (up === p) stop();
    });
    return p;
  };

  const viaServer = async (wav: Buffer): Promise<string> => {
    const url = await server();
    touch();
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(wav)], { type: "audio/wav" }), "clip.wav");
    form.append("response_format", "json");
    form.append("temperature", "0");
    form.append("language", language);
    const p = prompt();
    if (p) form.append("prompt", p);
    const res = await fetch(`${url}/inference`, { method: "POST", body: form });
    const body = (await res.json().catch(() => undefined)) as { text?: string; error?: string } | undefined;
    if (!res.ok || !body || body.error) throw new Error(`whisper-server: ${body?.error ?? `${res.status} ${res.statusText}`}`);
    return body.text ?? "";
  };

  /* ------------------------------------------------------------------- cli */

  const viaCli = (wav: Buffer): Promise<string> => {
    const bin = program("whisper-cli");
    if (!bin) throw new Error(`whisper-cli isn't in ${join(dir, "whisper")}. ${setupHint}`);
    const tmp = mkdtempSync(join(tmpdir(), "ck-voice-"));
    const file = join(tmp, "clip.wav");
    writeFileSync(file, wav);
    const p = prompt();
    const args = ["-m", model(), "-f", file, "-l", language, "-t", String(threads), "-nt", "-np", ...(p ? ["--prompt", p] : [])];
    return new Promise<string>((resolve, reject) => {
      const child = spawn(bin, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout?.on("data", (d: Buffer) => (out += d.toString()));
      child.stderr?.on("data", (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
      child.once("error", (e) => reject(new Error((e as NodeJS.ErrnoException).code === "ENOENT" ? `whisper-cli isn't installed. ${setupHint}` : e.message)));
      child.once("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`whisper-cli stopped (${code}): ${err.trim().split(/\r?\n/).slice(-3).join(" ")}`))));
    }).finally(() => rmSync(tmp, { recursive: true, force: true }));
  };

  return {
    async transcribe(audio) {
      if (!/wav/i.test(audio.type)) throw new Error(`whisper.cpp takes WAV (16 kHz mono), not ${audio.type}.`);
      busy++;
      try {
        return cleanTranscript(useServer ? await viaServer(audio.data) : await viaCli(audio.data));
      } finally {
        busy--;
        if (useServer) touch();
      }
    },
    /** Starts the server ahead of the first clip (a mic opening), so the model's loaded by the time it's needed. */
    async warm() {
      if (!useServer) return;
      await server();
      touch();
    },
    dispose: stop,
  };
}
