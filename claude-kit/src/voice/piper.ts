import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { HostVoice } from "../host/host.js";
import { EXE, findUnder, onPath, setupHint as hint, voiceDir } from "./files.js";

// Replies read aloud on this machine, free: piper() runs Piper, a neural voice
// on the CPU, as one process kept up while it's used (its voice loaded). Each
// thing to say is a line of JSON on its input; it writes a WAV for each and
// says where. scripts/voice-setup.mjs puts Piper and a voice in voiceDir().

export interface PiperOptions {
  /** Where Piper and its voices are: voiceDir(). */
  dir?: string;
  /** The piper program: found under dir/piper (else on the PATH) when left out. */
  bin?: string;
  /** The voice: its name in dir/piper-voices ("en_US-lessac-medium") or its .onnx's path. Left out: en_US-lessac-medium, else the first there. */
  voice?: string;
  /** A voice with several speakers: which. */
  speaker?: number;
  /** How fast: 1 is the voice's own pace; 1.1 (the default) a touch quicker. */
  speed?: number;
  /** Seconds of quiet after each sentence: 0.2. */
  pause?: number;
  /** Piper with nothing to say this long stops: 10 minutes. It starts again with the next reply. */
  idleMs?: number;
  /** Piper's own output, for a log. */
  log?: (line: string) => void;
}

/** The voice to read with: the one named (by name or path), else the default, else the first in the folder. */
export function piperVoice(dir: string, voice?: string): string | undefined {
  const voices = join(dir, "piper-voices");
  if (voice) {
    const p = isAbsolute(voice) || /[\\/]/.test(voice) ? voice : join(voices, voice.endsWith(".onnx") ? voice : `${voice}.onnx`);
    return existsSync(p) ? p : undefined;
  }
  const preferred = join(voices, "en_US-lessac-medium.onnx");
  if (existsSync(preferred)) return preferred;
  const first = existsSync(voices) ? readdirSync(voices).find((f) => f.endsWith(".onnx")) : undefined;
  return first && join(voices, first);
}

/** Words as one line for Piper: what's on several lines (a reply's paragraphs) said one after another. */
export const piperLine = (text: string) => JSON.stringify({ text: text.replace(/\s*\n+\s*/g, " ").trim() });

type Pending = { resolve: (path: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

/** Text to speech with Piper, as a ChatHost voice's `speak` (localVoice() puts it beside whisperCpp's transcribe). */
export function piper(o: PiperOptions = {}): HostVoice & { speak: NonNullable<HostVoice["speak"]>; dispose(): void; warm(): Promise<void>; ready(): boolean } {
  const dir = o.dir ?? voiceDir();
  const idleMs = o.idleMs ?? 10 * 60_000;
  const log = o.log ?? (() => undefined);
  const setupHint = hint(dir);
  const program = () => o.bin ?? findUnder(join(dir, "piper"), `piper${EXE}`) ?? `piper${EXE}`;
  const model = () => {
    const m = piperVoice(dir, o.voice);
    if (!m) throw new Error(`There's no Piper voice${o.voice ? ` ${o.voice}` : ""} in ${join(dir, "piper-voices")}. ${setupHint}`);
    return m;
  };

  let proc: ChildProcess | undefined;
  let out: string | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  /** What's been asked, in order: Piper answers each line with its WAV's path, in the same order. */
  let pending: Pending[] = [];

  const stop = () => {
    clearTimeout(idle);
    idle = undefined;
    const p = proc;
    proc = undefined;
    for (const x of pending.splice(0)) {
      clearTimeout(x.timer);
      x.reject(new Error("Piper stopped."));
    }
    if (p && p.exitCode === null) p.kill();
    if (out) rmSync(out, { recursive: true, force: true });
    out = undefined;
  };

  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => (pending.length ? touch() : stop()), idleMs);
    idle.unref?.();
  };

  /** Piper, up, its voice loaded (it loads with the first line). */
  const up = (): ChildProcess => {
    if (proc && proc.exitCode === null) return proc;
    const m = model();
    out = mkdtempSync(join(tmpdir(), "ck-piper-"));
    const args = ["--model", m, "--json-input", "--output_dir", out, "--length_scale", String(1 / (o.speed ?? 1.1)), "--sentence_silence", String(o.pause ?? 0.2), "--quiet"];
    if (o.speaker !== undefined) args.push("--speaker", String(o.speaker));
    log(`piper ${args.join(" ")}`);
    const child = spawn(program(), args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    proc = child;
    let buf = "";
    child.stdout!.on("data", (d: Buffer) => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        const next = pending.shift();
        if (!next) continue;
        clearTimeout(next.timer);
        next.resolve(line);
      }
    });
    child.stderr!.on("data", (d: Buffer) => d.toString().split(/\r?\n/).filter((l) => l.trim()).forEach(log));
    const gone = (why: string) => {
      if (proc !== child) return;
      proc = undefined;
      for (const x of pending.splice(0)) {
        clearTimeout(x.timer);
        x.reject(new Error(why));
      }
    };
    child.once("error", (e) => gone((e as NodeJS.ErrnoException).code === "ENOENT" ? `Piper isn't installed. ${setupHint}` : e.message));
    child.once("exit", (code) => gone(`Piper stopped (${code}).`));
    child.stdin!.on("error", () => undefined);
    return child;
  };

  return {
    async speak(text) {
      const line = piperLine(text);
      if (line === '{"text":""}') throw new Error("Nothing to read aloud.");
      const child = up();
      touch();
      const path = await new Promise<string>((resolve, reject) => {
        // Loading the voice takes a second; a long reply a few more.
        const timer = setTimeout(() => {
          pending = pending.filter((x) => x.timer !== timer);
          reject(new Error("Piper took too long."));
        }, 15_000 + text.length * 40);
        pending.push({ resolve, reject, timer });
        child.stdin!.write(`${line}\n`);
      });
      try {
        return { data: await readFile(path), type: "audio/wav" };
      } finally {
        void rm(path, { force: true }).catch(() => undefined);
        touch();
      }
    },
    /** Starts Piper ahead of the first reply, so its voice is loaded. */
    async warm() {
      up();
      touch();
    },
    dispose: stop,
    /** Piper and a voice are there to run. */
    ready() {
      if (!piperVoice(dir, o.voice)) return false;
      const bin = program();
      return /[\\/]/.test(bin) ? existsSync(bin) : onPath(bin);
    },
  };
}
