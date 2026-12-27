import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";
import { rms, speechWav, Vad } from "../audio.js";
import { speakable, speechChunks } from "../speech.js";
import type { AskDecision, ChatItem, ChatState, ClaudeTransport, ScreenContext } from "../types.js";
import { useUi } from "./context.js";
import { PicsContext, useImageUrl, type Pic } from "./images.js";
import { voiceCommand, type VoiceCommand } from "./commands.js";
import { lettered, optionsSaid, spokenPick, type Lettered, type LetteredOption } from "./lettered.js";
import { Smoke, type SmokeMood } from "./smoke.js";

// Talking to Claude: the mic (dictation into the box, and voice mode, where
// each thing said is sent and each reply read aloud), and replies read aloud.
// The host's voice turns speech into words (whisper.cpp, or the app's own);
// replies are spoken by the host's voice when it has one (speak), else by the
// browser's (speechSynthesis: the system's voices).

/* ----------------------------------------------------------------- icons */

export const MicIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
  </svg>
);

/** Voice mode: talking back and forth. */
export const TalkIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3" />
  </svg>
);

export const SpeakerIcon = ({ size = 14, off }: { size?: number; off?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" />
    {off ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />}
  </svg>
);

/* ------------------------------------------------------------------- mic */

/** Whether this page can reach a mic at all (a phone's page over plain http can't). */
export const micReachable = () =>
  typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia) && typeof window !== "undefined" && typeof (window.AudioContext ?? (window as { webkitAudioContext?: unknown }).webkitAudioContext) === "function";

/** A mic that wouldn't open, as a sentence. */
export function micError(e: unknown): string {
  const name = (e as DOMException)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "The mic isn't allowed here: allow it in the browser's or the system's privacy settings.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "There's no mic plugged in.";
  if (name === "NotReadableError" || name === "AbortError") return "The mic is busy in another app.";
  return e instanceof Error ? e.message : String(e);
}

/** Frames this long (at 48 kHz, ~43 ms) carry the mic's sound and its level. */
const FRAME = 2048;

/**
 * Safari's audio session (iOS): a page that set it to "ambient" so its sounds mix with the phone's music is refused
 * the mic ("AudioSession category is not compatible with audio capture"). While a mic is open it's "play-and-record",
 * and what the page had comes back when the last one closes.
 */
const audioSession = () => (typeof navigator !== "undefined" ? (navigator as Navigator & { audioSession?: { type: string } }).audioSession : undefined);
let micsOpen = 0;
let sessionWas: string | undefined;
function sessionForMic() {
  const session = audioSession();
  if (!session) return;
  if (micsOpen++ === 0) sessionWas = session.type;
  try {
    if (session.type !== "auto" && session.type !== "play-and-record") session.type = "play-and-record";
  } catch {
    /* a type this Safari doesn't take: getUserMedia says why */
  }
}
function sessionAfterMic() {
  const session = audioSession();
  if (!session || micsOpen === 0 || --micsOpen > 0) return;
  try {
    if (sessionWas !== undefined) session.type = sessionWas;
  } catch {
    /* stays as it is */
  }
  sessionWas = undefined;
}

/** The mic, open: each frame of its sound, with how loud it is, to `onFrame`. close() lets it go (the system's mic light goes off). */
export class Mic {
  onFrame?: (frame: Float32Array, level: number) => void;
  /** The latest frame's level, for a meter. */
  level = 0;
  readonly rate: number;
  readonly frameMs: number;
  private closed = false;

  private constructor(
    private readonly ctx: AudioContext,
    private readonly stream: MediaStream,
    private readonly src: MediaStreamAudioSourceNode,
    private readonly node: ScriptProcessorNode,
  ) {
    this.rate = ctx.sampleRate;
    this.frameMs = (FRAME / ctx.sampleRate) * 1000;
    node.onaudioprocess = (e) => {
      const frame = new Float32Array(e.inputBuffer.getChannelData(0));
      this.level = rms(frame);
      this.onFrame?.(frame, this.level);
    };
  }

  static async open(): Promise<Mic> {
    if (!micReachable()) throw new Error("There's no mic to reach from here.");
    sessionForMic();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      sessionAfterMic();
      throw e;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    if (ctx.state === "suspended") await ctx.resume().catch(() => undefined);
    const src = ctx.createMediaStreamSource(stream);
    // A script processor, not a worklet: it needs no module a page's CSP might refuse. Its output is silence.
    const node = ctx.createScriptProcessor(FRAME, 1, 1);
    src.connect(node);
    node.connect(ctx.destination);
    return new Mic(ctx, stream, src, node);
  }

  close() {
    this.onFrame = undefined;
    this.node.onaudioprocess = null;
    try {
      this.src.disconnect();
      this.node.disconnect();
    } catch {
      /* already apart */
    }
    this.stream.getTracks().forEach((t) => t.stop());
    void this.ctx.close().catch(() => undefined);
    if (!this.closed) sessionAfterMic();
    this.closed = true;
  }
}

/** A meter of the mic's level: bars that rise with it, drawn each frame from `level` without drawing the chat again. */
export function Level({ level, className }: { level: RefObject<number>; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    let shown = 0;
    const tick = () => {
      // Speech sits around 0.02 to 0.2: a curve so quiet talk still shows.
      const v = Math.min(1, Math.sqrt((level.current ?? 0) * 6));
      shown = v > shown ? v : shown * 0.85 + v * 0.15;
      el.current?.style.setProperty("--ck-level", shown.toFixed(3));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [level]);
  return (
    <span ref={el} className={`ck-level${className ? ` ${className}` : ""}`} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

/* --------------------------------------------------------------- speaker */

/** How the browser's voice reads: its name (one of speechSynthesis.getVoices()) and speed. */
export interface VoicePick {
  name?: string;
  rate?: number;
}

/** What's being read aloud: `id` is a reply's, for its button; `line`, the sentence or few being said now; `paused`, held mid-sentence. */
export interface SpeakState {
  speaking: boolean;
  id?: string;
  line?: string;
  paused?: boolean;
}

/** Where a reply was when someone cut in: the part being said, and what they didn't hear (the rest, and replies queued after it). */
export interface Cutoff {
  now: string;
  left: string;
}

const SPEED_KEY = "ck-voice-speed";

/** The system's voices, once the browser has them (they come a moment after the page). */
export function browserVoices(): Promise<SpeechSynthesisVoice[]> {
  if (typeof speechSynthesis === "undefined") return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      speechSynthesis.removeEventListener("voiceschanged", done);
      resolve(speechSynthesis.getVoices());
    };
    speechSynthesis.addEventListener("voiceschanged", done);
    setTimeout(done, 1500);
  });
}

/** The voice to read with: the one named, else a natural one in the page's language, else its default. */
function pickVoice(voices: SpeechSynthesisVoice[], name?: string): SpeechSynthesisVoice | undefined {
  if (name) {
    const v = voices.find((x) => x.name === name || x.voiceURI === name);
    if (v) return v;
  }
  const lang = (typeof navigator !== "undefined" && navigator.language) || "en-US";
  const same = voices.filter((v) => v.lang?.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
  return (
    same.find((v) => /natural|neural/i.test(v.name) && v.lang === lang) ??
    same.find((v) => /natural|neural/i.test(v.name)) ??
    same.find((v) => v.lang === lang && v.localService) ??
    same.find((v) => v.default) ??
    same[0] ??
    voices.find((v) => v.default)
  );
}

/** Whether replies can be read aloud here at all. */
export const canSpeak = (t?: ClaudeTransport, hostSpeaks?: boolean) => Boolean((hostSpeaks && t?.speak) || typeof speechSynthesis !== "undefined");

type SayOptions = { transport?: ClaudeTransport; host?: boolean; chat?: string; id?: string; voice?: VoicePick; onError?: (e: unknown) => void };
type Job = { text: string; o: SayOptions; done: () => void };

/** Reads replies aloud, one at a time, for the whole page: a new one stops the last unless it's queued after it. */
class Speaker {
  private jobs: Job[] = [];
  private running = false;
  private gen = 0;
  private cut?: () => void;
  private current?: SpeechSynthesisUtterance;
  private audio?: HTMLAudioElement;
  private snap: SpeakState = { speaking: false };
  private readonly subs = new Set<() => void>();
  // The host's voice plays through these, so how loud it is can be read (level).
  private ctx?: AudioContext;
  private tap?: AnalyserNode;
  /** The element a click started (prime), which plays every part; `tapped` once it goes through the analyser. */
  private el?: HTMLAudioElement;
  private tapped = false;
  private buf = new Float32Array(0);
  private via?: "host" | "browser";
  // The reply being read, in its parts, and which part is being said.
  private reading?: { parts: string[]; at: number };
  /** The next part, made while it was paused: it starts on resume(). */
  private held?: () => void;
  private rate = Number((typeof localStorage !== "undefined" && localStorage.getItem(SPEED_KEY)) || 1) || 1;

  get state() {
    return this.snap;
  }
  subscribe = (cb: () => void) => {
    this.subs.add(cb);
    return () => void this.subs.delete(cb);
  };
  private set(s: SpeakState) {
    if (s.speaking === this.snap.speaking && s.id === this.snap.id && s.line === this.snap.line && s.paused === this.snap.paused) return;
    this.snap = s;
    this.subs.forEach((cb) => cb());
  }

  /** Called from a click: the audio context the host's voice is measured through (a page may not start one later, unasked). */
  prime() {
    if (typeof window === "undefined") return;
    this.primeCtx();
    // A phone only lets a sound start from a tap, and then lets the element that played start again by itself: this
    // one plays a moment of silence in the click, and every part of a reply after it. A blob, which a strict CSP takes.
    if (this.el || typeof Audio === "undefined") return;
    try {
      const a = new Audio();
      const url = URL.createObjectURL(new Blob([speechWav([new Float32Array(1600)], 16000) as BlobPart], { type: "audio/wav" }));
      a.src = url;
      void a.play().catch(() => undefined).finally(() => URL.revokeObjectURL(url));
      this.el = a;
    } catch {
      /* each part in an element of its own, then */
    }
  }

  private primeCtx() {
    if (this.ctx) return;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (typeof Ctx !== "function") return;
    try {
      const ctx = new Ctx();
      const tap = ctx.createAnalyser();
      tap.fftSize = 1024;
      tap.connect(ctx.destination);
      this.ctx = ctx;
      this.tap = tap;
      this.buf = new Float32Array(tap.fftSize);
      if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    } catch {
      /* unmeasured, then */
    }
  }

  /** How loud what's being read is now, 0 to 1; undefined when it can't be told (the browser's voice gives no sound to measure). */
  get level(): number | undefined {
    if (this.via !== "host" || !this.tap || this.ctx?.state !== "running") return undefined;
    if (!this.audio || this.audio.paused) return 0;
    this.tap.getFloatTimeDomainData(this.buf);
    return rms(this.buf);
  }

  /** How fast it reads, 1 being the voice's own pace; kept for next time. A change is heard at once. */
  get speed() {
    return this.rate;
  }
  set speed(r: number) {
    this.rate = Math.round(Math.min(1.8, Math.max(0.7, r)) * 100) / 100;
    if (this.audio) this.audio.playbackRate = this.rate;
    try {
      localStorage.setItem(SPEED_KEY, String(this.rate));
    } catch {
      /* not kept */
    }
  }

  /** Holds what's being read mid-sentence (resume() carries on from there). Whether there was anything to hold. */
  pause(): boolean {
    if (!this.snap.speaking || this.snap.paused) return false;
    this.audio?.pause();
    if (this.via === "browser" && typeof speechSynthesis !== "undefined") speechSynthesis.pause();
    this.set({ ...this.snap, paused: true });
    return true;
  }

  resume() {
    if (!this.snap.paused) return;
    const held = this.held;
    this.held = undefined;
    if (held) held();
    else void this.audio?.play().catch(() => undefined);
    if (this.via === "browser" && typeof speechSynthesis !== "undefined") speechSynthesis.resume();
    this.set({ ...this.snap, paused: false });
  }

  /** Where the reading is, for someone cutting in. */
  cutoff(): Cutoff | undefined {
    const r = this.reading;
    if (!r || !this.snap.speaking) return undefined;
    return { now: r.parts[r.at] ?? "", left: [...r.parts.slice(r.at + 1), ...this.jobs.map((j) => j.text)].join(" ").trim() };
  }

  /** Reads a reply's markdown aloud (as speakable() says it); resolves once it's read or stopped. `queue` waits for what's being read first. */
  say(markdown: string, o: SayOptions = {}, queue = false): Promise<void> {
    if (!queue) this.stop();
    const text = speakable(markdown);
    if (!text) return Promise.resolve();
    return new Promise((done) => {
      this.jobs.push({ text, o, done });
      void this.pump();
    });
  }

  /** Stops reading, and drops what was queued. */
  stop() {
    this.gen++;
    const jobs = this.jobs;
    this.jobs = [];
    jobs.forEach((j) => j.done());
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    this.audio?.pause();
    this.audio = undefined;
    this.reading = undefined;
    this.held = undefined;
    this.cut?.();
    this.set({ speaking: false });
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    const gen = this.gen;
    while (this.jobs.length && gen === this.gen) {
      const job = this.jobs.shift()!;
      this.set({ speaking: true, id: job.o.id, paused: this.snap.paused });
      try {
        await this.read(job, gen);
      } catch (e) {
        job.o.onError?.(e);
      }
      job.done();
    }
    this.running = false;
    if (gen === this.gen) this.set({ speaking: false });
    else if (this.jobs.length) void this.pump();
  }

  private async read(job: Job, gen: number) {
    const { transport: t, host, chat, voice, id } = job.o;
    if (host && t?.speak) {
      this.via = "host";
      // The host's voice, a few sentences at a time (so the first are heard soon), the next made while this one plays.
      const parts = speechChunks(job.text, 280);
      let next = t.speak(parts[0], chat);
      for (let i = 0; i < parts.length; i++) {
        const audio = await next;
        if (gen !== this.gen) return;
        if (i + 1 < parts.length) next = t.speak(parts[i + 1], chat);
        this.reading = { parts, at: i };
        this.set({ speaking: true, id, line: parts[i], paused: this.snap.paused });
        await this.play(audio.bytes, audio.type, gen);
        if (gen !== this.gen) return;
      }
      return;
    }
    if (typeof speechSynthesis === "undefined") throw new Error("There's no voice here to read it aloud.");
    this.via = "browser";
    const voices = await browserVoices();
    const v = pickVoice(voices, voice?.name);
    // A sentence or two at a time: the browser's voice cuts a long one off.
    const parts = speechChunks(job.text);
    for (let i = 0; i < parts.length; i++) {
      if (gen !== this.gen) return;
      this.reading = { parts, at: i };
      this.set({ speaking: true, id, line: parts[i], paused: this.snap.paused });
      await this.utter(parts[i], v, (voice?.rate ?? 1.05) * this.rate);
    }
  }

  private utter(text: string, v: SpeechSynthesisVoice | undefined, rate: number): Promise<void> {
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      if (v) {
        u.voice = v;
        u.lang = v.lang;
      }
      u.rate = rate;
      // Kept, so it isn't collected mid-word (Chrome then never says it ended); and a ceiling, in case it doesn't anyway.
      this.current = u;
      const safety = setTimeout(finish, 5000 + text.length * 120);
      function finish() {
        clearTimeout(safety);
        resolve();
      }
      this.cut = finish;
      u.onend = finish;
      u.onerror = finish;
      speechSynthesis.speak(u);
    });
  }

  private play(bytes: Uint8Array, type: string, gen: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (gen !== this.gen) return resolve();
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
      const a = this.el ?? new Audio();
      a.src = url;
      a.playbackRate = this.rate;
      this.audio = a;
      // Through the analyser, so the orb moves with it; only while the context runs (a suspended one would play nothing).
      // The click's element goes through it once, for good.
      if (this.ctx?.state === "running" && this.tap && !(a === this.el && this.tapped)) {
        try {
          this.ctx.createMediaElementSource(a).connect(this.tap);
          if (a === this.el) this.tapped = true;
        } catch {
          /* plays as it is */
        }
      } else if (a === this.el && this.tapped && this.ctx?.state === "suspended") void this.ctx.resume().catch(() => undefined);
      const finish = () => {
        URL.revokeObjectURL(url);
        resolve();
      };
      this.cut = finish;
      a.onended = finish;
      a.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("That audio didn't play."));
      };
      const start = () =>
        a.play().catch((e: unknown) => {
          URL.revokeObjectURL(url);
          reject(e);
        });
      if (this.snap.paused) this.held = () => void start();
      else void start();
    });
  }
}

/** The page's one speaker. */
export const speaker = new Speaker();

/** What's being read aloud, kept up. */
export const useSpeaking = (): SpeakState => useSyncExternalStore(speaker.subscribe, () => speaker.state, () => speaker.state);

/* ------------------------------------------------------------ live words */

/** Dictation stops by itself after this long. */
const MAX_DICTATION_MS = 3 * 60_000;
/** Shorter than this is a click, not words. */
const MIN_CLIP_MS = 350;
/** While someone talks, what they've said so far is written down this often (a warm whisper-server does a clip in ~0.2 s). */
const LIVE_MS = 900;

/**
 * The words so far, while someone talks: every LIVE_MS the clip so far (`take`) is transcribed, one at a time (a
 * tick is skipped while one's out), so they see what's heard as they say it. stop() keeps the words and drops
 * what's on its way; set() puts the final transcription (or "") in their place.
 */
function useLiveWords(transcribe: (wav: Uint8Array) => Promise<string>) {
  const [words, setWords] = useState("");
  const gen = useRef(0);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const fn = useRef(transcribe);
  fn.current = transcribe;

  const stop = useCallback(() => {
    clearInterval(timer.current);
    timer.current = undefined;
    gen.current++;
  }, []);

  const run = useCallback(
    (take: () => { frames: Float32Array[]; rate: number } | undefined) => {
      stop();
      const g = gen.current;
      let busy = false;
      let had = 0;
      timer.current = setInterval(() => {
        const clip = busy ? undefined : take();
        if (!clip || clip.frames.length === had) return;
        const ms = clip.frames.reduce((n, f) => n + f.length, 0) / (clip.rate / 1000);
        if (ms < MIN_CLIP_MS) return;
        busy = true;
        had = clip.frames.length;
        fn.current(speechWav(clip.frames, clip.rate))
          .then((w) => g === gen.current && w && setWords(w))
          // The final transcription says what went wrong, if anything did.
          .catch(() => undefined)
          .finally(() => (busy = false));
      }, LIVE_MS);
    },
    [stop],
  );

  const set = useCallback(
    (w: string) => {
      stop();
      setWords(w);
    },
    [stop],
  );

  useEffect(() => stop, [stop]);
  return { words, run, stop, set };
}

/* ------------------------------------------------------------- dictation */

export type DictationState = "idle" | "opening" | "recording" | "transcribing";

/** The mic into the box: start, talk, stop, and the words come back (`onText`); `words` is what's heard so far, as they talk. */
export function useDictation(o: { transport: ClaudeTransport; chat: string; onText: (text: string) => void; onError: (message: string) => void }) {
  const [state, setState] = useState<DictationState>("idle");
  const [since, setSince] = useState(0);
  const level = useRef(0);
  const mic = useRef<Mic | undefined>(undefined);
  const frames = useRef<Float32Array[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const opts = useRef(o);
  opts.current = o;
  const live = useLiveWords((data) => opts.current.transport.transcribe!({ data, type: "audio/wav" }, opts.current.chat));

  const close = () => {
    clearTimeout(timer.current);
    live.stop();
    mic.current?.close();
    mic.current = undefined;
    level.current = 0;
  };

  const stop = useCallback(async () => {
    const m = mic.current;
    if (!m) return;
    const clip = frames.current;
    frames.current = [];
    close();
    const ms = clip.reduce((n, f) => n + f.length, 0) / (m.rate / 1000);
    if (ms < MIN_CLIP_MS) {
      live.set("");
      return setState("idle");
    }
    setState("transcribing");
    try {
      const { transport: t, chat } = opts.current;
      const text = await t.transcribe!({ data: speechWav(clip, m.rate), type: "audio/wav" }, chat);
      if (text) opts.current.onText(text);
      else opts.current.onError("Didn't catch any words.");
    } catch (e) {
      opts.current.onError(e instanceof Error ? e.message : String(e));
    } finally {
      live.set("");
      setState("idle");
    }
  }, []);

  const start = useCallback(async () => {
    if (mic.current || !opts.current.transport.transcribe) return;
    setState("opening");
    void opts.current.transport.warmVoice?.().catch(() => undefined);
    try {
      const m = await Mic.open();
      mic.current = m;
      frames.current = [];
      m.onFrame = (f, l) => {
        frames.current.push(f);
        level.current = l;
      };
      live.run(() => (mic.current === m ? { frames: frames.current.slice(), rate: m.rate } : undefined));
      setSince(Date.now());
      setState("recording");
      timer.current = setTimeout(() => void stop(), MAX_DICTATION_MS);
    } catch (e) {
      setState("idle");
      opts.current.onError(micError(e));
    }
  }, [stop]);

  const cancel = useCallback(() => {
    frames.current = [];
    close();
    live.set("");
    setState("idle");
  }, []);

  // A chat switched away from, or the composer gone: the mic goes.
  useEffect(() => cancel, [o.chat]);

  return { state, since, level, words: live.words, start, stop, cancel };
}

/* ------------------------------------------------------------ voice mode */

/** held: Claude's voice paused mid-sentence because they said "hold on"; "go on" carries on. */
export type VoicePhase = "off" | "starting" | "listening" | "hearing" | "transcribing" | "sending" | "waiting" | "speaking" | "held";

/** What goes with each message said in voice mode, so Claude talks back the way people do on a call. */
export const VOICE_CONTEXT: ScreenContext = {
  id: "ck-voice",
  label: "Voice",
  always: true,
  text: "This was said out loud and transcribed (expect sound-alike words), and your reply is read aloud. Talk like you're on a relaxed call with a friend: casual and warm, contractions, plain words, no preamble. Keep it to a sentence or two unless they ask for more. Nothing that doesn't read aloud: no markdown, tables, code, lists, file paths or links. Before anything that takes more than a moment (tools, searching, edits), say a quick heads-up first, like \"Sure, one sec.\" After, give the gist of what you found or did and leave the details in the chat. One question at a time. When you offer options or ask yes or no, put them in a choice block (await_feedback, kind choice with two to four short labels, or kind confirm) rather than only saying them: they show lettered A, B, C, D to tap or say, and the block's title and options are read out for you, so don't repeat them. Before anything destructive or hard to undo (deleting, overwriting, pushing, sending something, restarting), say in a sentence what you're about to do and ask with a confirm block; go ahead only on a yes. Offer next steps as a choice only when it's genuinely unclear what they'll want next. If they correct a word the transcription got wrong (a name, a term) and you have a way to add it to the voice's vocabulary, do.",
};

/** What goes with a message said over Claude: where it was cut off, and what they didn't hear. */
const cutContext = (c: Cutoff): ScreenContext => ({
  id: "ck-voice-cut",
  label: "Cut in",
  text: `They talked over you while you were saying: "${c.now}".${c.left ? ` They didn't hear the rest: "${c.left.length > 400 ? `${c.left.slice(0, 400)}…` : c.left}".` : ""} Go from what they say now, and bring up what they missed only if it matters.`,
});

/** "Shorter" and "more detail": said as they are, with what they mean. */
const REDO: Record<"shorter" | "longer", ScreenContext> = {
  shorter: { id: "ck-voice-redo", label: "Shorter", text: "They want your last answer again, shorter: just the gist, in a sentence or two. Don't redo any work." },
  longer: { id: "ck-voice-redo", label: "More detail", text: "They want more detail on your last answer: it's fine to go longer this time (still nothing that doesn't read aloud)." },
};

/** Waits this long after a reply's read before listening again, so the end of it isn't heard as the person. */
const AFTER_SPEAKING_MS = 350;
/** Quiet this long while Claude works, and it says what it's at. */
const STILL_MS = 12_000;
/**
 * Talking over Claude (while it speaks or works): louder than this, and for longer, than talk to it otherwise. The
 * mic's echo canceller takes out most of Claude's own voice; this keeps what's left of it from cutting Claude off.
 */
const OVER_CLAUDE = { minLevel: 0.03, overNoise: 4, startMs: 260 };

/** "a, b, or c". */
const either = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")}, or ${xs.at(-1)}`);

/**
 * Voice mode: listens, and each thing said (once they pause) is transcribed and sent; each reply is read aloud as
 * it lands, then it listens again. Talking while Claude speaks holds it mid-sentence: what they say then goes with
 * where it was cut off (or a short "hold on", "go on", "say that again", "talk faster" is done right here, and a
 * cough lets it carry on). An ask or a choice is read out with its options lettered, answered by letter, place,
 * label or yes or no. While Claude works quietly it says now and then what it's at, and a background job that
 * finishes is said. Muted, the mic hears nothing and Claude still talks.
 */
export function useVoiceMode(o: {
  transport: ClaudeTransport;
  chat: ChatState;
  /** Sends what was said, as the composer would (with the page's chips), VOICE_CONTEXT and `extra`. */
  send: (text: string, extra?: ScreenContext[]) => Promise<void>;
  hostSpeaks: boolean;
  voice?: VoicePick;
  /** What Claude's at while it works ("Looking it up"), for saying so when it's been quiet a while. */
  doing?: string;
  onError: (message: string) => void;
}) {
  const [phase, setPhaseState] = useState<VoicePhase>("off");
  const [muted, setMutedState] = useState(false);
  const phaseRef = useRef<VoicePhase>("off");
  const mutedRef = useRef(false);
  const level = useRef(0);
  const mic = useRef<Mic | undefined>(undefined);
  const vad = useRef<Vad | undefined>(undefined);
  /** Hears them start talking over Claude. */
  const over = useRef<Vad | undefined>(undefined);
  const frames = useRef<Float32Array[]>([]);
  const preroll = useRef<Float32Array[]>([]);
  /** Replies already read (or there before voice mode began), asks and blocks already said. */
  const said = useRef(new Set<string>());
  /** Where Claude's voice was when they cut in, for the next message. */
  const cut = useRef<Cutoff | undefined>(undefined);
  /** They said hold on: Claude's voice waits for go on. */
  const held = useRef(false);
  /** Since when Claude's been working without a word, and what it last said it was at. */
  const quietAt = useRef(0);
  const lastStill = useRef<{ what: string; at: number } | undefined>(undefined);
  /** Background jobs seen running in voice mode, so their ending is said. */
  const jobsSeen = useRef(new Set<string>());
  /** The chat's rows when voice mode began: what's after is this call's (the stage's glances). */
  const since = useRef(0);
  const opts = useRef(o);
  opts.current = o;
  // What's heard so far, as they talk; then what was heard, until it's sent.
  const live = useLiveWords((data) => opts.current.transport.transcribe!({ data, type: "audio/wav" }, opts.current.chat.id));

  const setPhase = (p: VoicePhase) => {
    if (p !== phaseRef.current) {
      over.current?.reset();
      if (p === "waiting") quietAt.current = Date.now();
    }
    phaseRef.current = p;
    setPhaseState(p);
  };
  const working = (c: ChatState) => c.status === "working" || c.status === "starting";
  /** Claude busy on its own: nothing waits on the person. */
  const busy = () => working(opts.current.chat) && !opts.current.chat.blocks?.length && !opts.current.chat.asks.length;
  /** Waiting on Claude, or listening. */
  const idle = () => setPhase(busy() ? "waiting" : "listening");
  /** Nothing said after all (a cough, a door): Claude carries on where it was, unless they asked it to hold; else it listens. */
  const back = () => {
    if (!speaker.state.paused) return idle();
    if (held.current) return setPhase("held");
    cut.current = undefined;
    speaker.resume();
    setPhase("speaking");
  };
  const sayOpts = () => ({ transport: opts.current.transport, host: opts.current.hostSpeaks, chat: opts.current.chat.id, voice: opts.current.voice, onError: (e: unknown) => opts.current.onError(e instanceof Error ? e.message : String(e)) });
  const lastReply = () => opts.current.chat.items.findLast((i) => i.kind === "claude")?.text;

  /** Listening again, once what's being read is done and Claude isn't working. */
  const settle = useCallback(() => {
    const p = phaseRef.current;
    if (p === "off" || p === "starting" || p === "hearing" || p === "transcribing" || p === "sending") return;
    if (speaker.state.paused) return setPhase(held.current ? "held" : "speaking");
    if (speaker.state.speaking) return setPhase("speaking");
    if (busy()) return setPhase("waiting");
    if (p !== "listening") {
      setPhase("waiting");
      setTimeout(() => {
        if (phaseRef.current !== "waiting" || speaker.state.speaking || busy()) return;
        vad.current?.reset();
        frames.current = [];
        setPhase("listening");
      }, AFTER_SPEAKING_MS);
    }
  }, []);

  /** The question waiting, answered with one of its lettered options (said, or tapped on the stage). */
  const choose = useCallback(
    async (l: Lettered, o: LetteredOption) => {
      const t = opts.current.transport;
      speaker.stop();
      held.current = false;
      cut.current = undefined;
      setPhase("waiting");
      try {
        if (l.kind === "ask") await t.answer(l.id, o.value as AskDecision);
        else await t.reply?.(l.id, { value: o.value });
      } catch (e) {
        opts.current.onError(e instanceof Error ? e.message : String(e));
      }
      settle();
    },
    [settle],
  );

  /** Carries on reading what was held (they said go on, or tapped the orb). */
  const goOn = useCallback(() => {
    held.current = false;
    cut.current = undefined;
    if (!speaker.state.paused) return idle();
    speaker.resume();
    setPhase("speaking");
  }, []);

  /** A command said: done here, nothing sent. False when it's nothing to do here (sent as words instead). */
  const command = (cmd: VoiceCommand): boolean => {
    const paused = speaker.state.paused;
    switch (cmd) {
      case "hold":
        if (!paused) {
          idle();
          return true;
        }
        held.current = true;
        setPhase("held");
        return true;
      case "go":
        if (!paused) return false;
        goOn();
        return true;
      case "again": {
        const last = lastReply();
        if (!last) return false;
        held.current = false;
        cut.current = undefined;
        void speaker.say(last, sayOpts());
        setPhase("speaking");
        return true;
      }
      case "faster":
      case "slower":
        speaker.speed += cmd === "faster" ? 0.15 : -0.15;
        if (paused) goOn();
        else {
          void speaker.say(cmd === "faster" ? "Okay, faster." : "Okay, slower.", sayOpts());
          setPhase("speaking");
        }
        return true;
      default:
        return false;
    }
  };

  const heard = async (clip: Float32Array[], rate: number) => {
    setPhase("transcribing");
    live.stop();
    const { transport: t, chat } = opts.current;
    let text = "";
    try {
      text = await t.transcribe!({ data: speechWav(clip, rate), type: "audio/wav" }, chat.id);
    } catch (e) {
      opts.current.onError(e instanceof Error ? e.message : String(e));
    }
    if (phaseRef.current !== "transcribing") return live.set("");
    live.set(text);
    if (!text) return back();
    const cmd = voiceCommand(text);
    if (cmd && command(cmd)) return live.set("");
    // A question waiting: its letter, its place, its words, or yes or no answer it. Anything else answers a block
    // in words (sent, below); an ask only takes one of its two.
    const l = lettered(opts.current.chat, Boolean(t.reply));
    const o = l && spokenPick(text, l);
    if (l && o) {
      live.set("");
      return void choose(l, o);
    }
    if (l?.kind === "ask") {
      live.set("");
      void speaker.say("Sorry, was that A, yes, or B, no?", sayOpts());
      return setPhase("speaking");
    }
    // Said over Claude: the rest of what it was saying goes, and where it was cut off goes with the message.
    const extra: ScreenContext[] = [];
    if (cut.current) extra.push(cutContext(cut.current));
    if (cmd === "shorter" || cmd === "longer") extra.push(REDO[cmd]);
    if (speaker.state.speaking) speaker.stop();
    held.current = false;
    cut.current = undefined;
    setPhase("sending");
    try {
      await opts.current.send(text, extra);
      setPhase("waiting");
    } catch (e) {
      opts.current.onError(e instanceof Error ? e.message : String(e));
      idle();
    } finally {
      live.set("");
    }
  };

  const onFrame = (frame: Float32Array, l: number) => {
    const m = mic.current;
    const v = vad.current;
    const b = over.current;
    if (!m || !v || !b) return;
    if (mutedRef.current) {
      level.current = 0;
      return;
    }
    level.current = l;
    const p = phaseRef.current;
    const overClaude = p === "speaking" || p === "waiting";
    if (!overClaude && p !== "listening" && p !== "hearing" && p !== "held") return;
    const r = overClaude ? b.push(l) : v.push(l);
    if (r === "start") {
      // Talking over Claude: its voice holds where it is, and what they say is heard from here.
      if (overClaude) {
        if (p === "speaking") {
          cut.current = speaker.cutoff();
          speaker.pause();
        }
        v.begin();
      }
      frames.current = [...preroll.current, frame];
      preroll.current = [];
      setPhase("hearing");
      live.run(() => (phaseRef.current === "hearing" && mic.current === m ? { frames: frames.current.slice(), rate: m.rate } : undefined));
      return;
    }
    if (p !== "hearing") {
      // A little of what came before, so the first word isn't clipped.
      preroll.current.push(frame);
      if (preroll.current.length > 8) preroll.current.shift();
      return;
    }
    frames.current.push(frame);
    if (r === "end" || r === "max") {
      const clip = frames.current;
      frames.current = [];
      if (clip.length * m.frameMs < MIN_CLIP_MS + 1100) {
        live.set("");
        return back();
      }
      void heard(clip, m.rate);
    }
  };

  const end = useCallback(() => {
    mic.current?.close();
    mic.current = undefined;
    vad.current = undefined;
    over.current = undefined;
    frames.current = [];
    preroll.current = [];
    level.current = 0;
    held.current = false;
    cut.current = undefined;
    mutedRef.current = false;
    setMutedState(false);
    live.set("");
    if (phaseRef.current !== "off") speaker.stop();
    setPhase("off");
  }, []);

  const start = useCallback(async () => {
    if (phaseRef.current !== "off" || !opts.current.transport.transcribe) return;
    // In the click, so the reply's voice can be measured for the orb.
    speaker.prime();
    setPhase("starting");
    void opts.current.transport.warmVoice?.().catch(() => undefined);
    // What's there already isn't read out.
    const c = opts.current.chat;
    said.current = new Set(c.items.filter((i) => i.kind === "claude").map((i) => i.id));
    c.asks.forEach((a) => said.current.add(a.id));
    c.blocks?.forEach((b) => said.current.add(b.id));
    jobsSeen.current = new Set((c.jobs ?? []).filter((j) => !j.ended).map((j) => j.id));
    since.current = c.items.length;
    lastStill.current = undefined;
    try {
      const m = await Mic.open();
      if ((phaseRef.current as VoicePhase) !== "starting") return m.close();
      mic.current = m;
      vad.current = new Vad({ frameMs: m.frameMs });
      over.current = new Vad({ frameMs: m.frameMs, ...OVER_CLAUDE });
      m.onFrame = onFrame;
      idle();
    } catch (e) {
      setPhase("off");
      opts.current.onError(micError(e));
    }
  }, []);

  /** The mic off (Claude still talks), or on again. */
  const toggleMute = useCallback(() => {
    if (phaseRef.current === "off") return;
    const on = !mutedRef.current;
    mutedRef.current = on;
    setMutedState(on);
    level.current = 0;
    vad.current?.reset();
    if (on && phaseRef.current === "hearing") {
      // What they were saying goes with the mic.
      frames.current = [];
      live.set("");
      back();
    }
  }, []);

  /** Stops what's being read (the orb tapped), and listens; where it stopped goes with the next message. */
  const skip = useCallback(() => {
    cut.current = speaker.cutoff();
    held.current = false;
    speaker.stop();
    if (phaseRef.current === "speaking") {
      setPhase("waiting");
      settle();
    }
  }, [settle]);

  // Replies, asks and blocks as they land: read aloud, in order.
  const { chat } = o;
  useEffect(() => {
    const p = phaseRef.current;
    if (p === "off" || p === "starting") return;
    // They're talking, or just did: a reply landing now isn't read over them (they've moved on), and an ask or a
    // block waits to be read until they're done.
    const quiet = p === "hearing" || p === "transcribing" || p === "sending";
    const s = sayOpts();
    for (const it of chat.items)
      if (it.kind === "claude" && !said.current.has(it.id)) {
        said.current.add(it.id);
        if (!quiet) void speaker.say(it.text, { ...s, id: it.id }, true);
      }
    if (quiet) return;
    // The question waiting, with its options lettered to say back.
    const l = lettered(chat, Boolean(opts.current.transport.reply));
    for (const a of chat.asks)
      if (!said.current.has(a.id)) {
        said.current.add(a.id);
        void speaker.say(`${a.title}. A, yes, or B, no?`, s, true);
      }
    for (const b of chat.blocks ?? [])
      if (!said.current.has(b.id)) {
        said.current.add(b.id);
        const mine = l?.kind === "block" && l.id === b.id ? l : undefined;
        const options = (b.props as { options?: { label?: string }[] } | undefined)?.options?.map((x) => x.label).filter((x): x is string => Boolean(x)) ?? [];
        void speaker.say([b.title ?? "I've put something on screen for you.", mine ? optionsSaid(mine) : options.length ? `${either(options)}?` : ""].join(" "), s, true);
      }
    if (chat.status === "error" && !said.current.has(`error:${chat.error}`)) {
      said.current.add(`error:${chat.error}`);
      void speaker.say("Hmm, Claude Code stopped. What happened is in the chat.", s, true);
    }
    settle();
  }, [chat.items, chat.asks, chat.blocks, chat.status]);

  // A background job that ends while they're on: said, after whatever's being read.
  useEffect(() => {
    const p = phaseRef.current;
    if (p === "off" || p === "starting") return;
    for (const j of chat.jobs ?? []) {
      if (j.kind === "scheduled") continue;
      if (!j.ended) {
        jobsSeen.current.add(j.id);
        continue;
      }
      if (!jobsSeen.current.delete(j.id) || j.ended === "stopped") continue;
      if (p !== "hearing" && p !== "transcribing" && p !== "sending") void speaker.say(`${j.title}: ${j.ended === "completed" ? "done" : "that one failed"}.`, sayOpts(), true);
    }
  }, [chat.jobs]);

  // Claude working without a word for a while: it says what it's at, now and then.
  const on = phase !== "off";
  useEffect(() => {
    if (!on) return;
    const id = setInterval(() => {
      if (phaseRef.current !== "waiting" || !busy() || speaker.state.speaking) return;
      const now = Date.now();
      if (now - quietAt.current < STILL_MS) return;
      const what = opts.current.chat.activity ?? opts.current.doing ?? "Working on it";
      const last = lastStill.current;
      if (last && last.what === what && now - last.at < 30_000) return;
      lastStill.current = { what, at: now };
      quietAt.current = now;
      void speaker.say(`Still ${what.charAt(0).toLowerCase()}${what.slice(1)}.`, sayOpts(), true);
    }, 1000);
    return () => clearInterval(id);
  }, [on]);

  // Done reading: listening again (or waiting on Claude).
  const speaking = useSpeaking().speaking;
  useEffect(() => {
    if (speaking) {
      if (phaseRef.current === "waiting" || phaseRef.current === "listening") setPhase("speaking");
    } else if (phaseRef.current === "speaking" || phaseRef.current === "held") {
      held.current = false;
      settle();
    }
  }, [speaking]);

  // Another chat, or the chat gone: voice mode ends.
  useEffect(() => end, [o.chat.id]);

  return { phase, muted, level, words: live.words, since: since.current, start, end, toggleMute, skip, goOn, choose, canReply: Boolean(o.transport.reply) };
}

export type VoiceMode = ReturnType<typeof useVoiceMode>;

/** Voice mode's state, in a few words: `doing` is what Claude's at while it works ("Looking it up"). */
export function phaseWord(phase: VoicePhase, chat: ChatState, muted = false, doing?: string): string {
  if (muted && (phase === "listening" || phase === "hearing")) return "You're muted";
  switch (phase) {
    case "starting":
      return "One sec…";
    case "listening":
      return lettered(chat) ? "Tap one, or say its letter" : chat.blocks?.length ? "Say your answer, or pick it on screen" : "Go ahead, I'm listening";
    case "hearing":
      return "Listening…";
    case "transcribing":
    case "sending":
      return "Got it…";
    case "waiting":
      return `${chat.activity ?? doing ?? "Thinking"}…`;
    case "speaking":
      return "Just talk to cut in";
    case "held":
      return "Holding. Say go on, or tap the orb";
    default:
      return "";
  }
}

/* ----------------------------------------------------------------- stage */

const MicOffIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 9.5V6a3 3 0 0 0-5.8-1.1M9 9v2a3 3 0 0 0 4.6 2.5M5.5 11a6.5 6.5 0 0 0 10.4 5.2M18.5 11a6.5 6.5 0 0 1-.5 2.5M12 17.5V21M4 4l16 16" />
  </svg>
);

const EndIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

/** The chat, from the stage. */
const ChatIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5z" />
  </svg>
);

/** Back to the stage, from the chat. */
export const StageIcon = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
  </svg>
);

/**
 * Voice mode's orb: a glass sphere with smoke in it (smoke.ts) that the sound ripples through. `level` is read each
 * frame (the mic's, or the reply's as it plays); undefined is a voice that can't be measured (the browser's), and it
 * moves by itself. `tint` streaks the smoke with a running job's colour. Without WebGL it's the CSS orb, swelling
 * with --ck-level.
 */
export function Orb({ level, mood = "listening", tint, className }: { level: () => number | undefined; mood?: SmokeMood; tint?: string; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [smoky, setSmoky] = useState(true);
  const read = useRef(level);
  read.current = level;
  const feel = useRef(mood);
  feel.current = mood;
  const tinted = useRef(tint);
  tinted.current = tint;
  useEffect(() => {
    const smoke = smoky && canvas.current ? Smoke.create(canvas.current) : undefined;
    if (smoky && !smoke) return void setSmoky(false);
    let raf = 0;
    let shown = 0;
    const tick = (now: number) => {
      const raw = read.current();
      if (smoke) smoke.frame(raw, feel.current, now, tinted.current);
      else if (el.current) {
        el.current.classList.toggle("is-free", raw === undefined);
        // Speech sits around 0.02 to 0.2: a curve so quiet talk still shows. Quick to rise, slow to fall.
        const v = Math.min(1, Math.sqrt((raw ?? 0) * 6));
        shown = v > shown ? shown * 0.45 + v * 0.55 : shown * 0.9 + v * 0.1;
        el.current.style.setProperty("--ck-level", shown.toFixed(3));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      smoke?.dispose();
    };
  }, [smoky]);
  return smoky ? (
    <canvas ref={canvas} className={`ck-smoke${className ? ` ${className}` : ""}`} aria-hidden="true" />
  ) : (
    <span ref={el} className={`ck-orb${className ? ` ${className}` : ""}`} aria-hidden="true" />
  );
}

/** The colours a background job takes around the orb when the app gives it none, picked by its id so it keeps one. */
const JOB_COLORS = ["#7cb8ff", "#b48cff", "#5fd3b0", "#e2bd68", "#ff8fb1", "#8be0ff"];
const jobColor = (id: string) => JOB_COLORS[[...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % JOB_COLORS.length];

type ToolRow = Extract<ChatItem, { kind: "tool" }>;
/** Something Claude did on this call, as a card under the orb: an image it made or showed, a file it changed, or the app's own (context it loaded). */
type Glance = { key: string; label: string; sub?: string; icon?: ReactNode; pic?: Pic; path?: string };

/** The last few things Claude did since voice mode began, newest last; a file changed twice is one card. */
function glancesOf(items: ChatItem[], since: number, own?: (item: ToolRow) => { label: string; sub?: string; icon?: ReactNode } | undefined): Glance[] {
  const out = new Map<string, Glance>();
  const put = (g: Glance) => {
    out.delete(g.key);
    out.set(g.key, g);
  };
  for (const it of items.slice(since)) {
    if (it.kind !== "tool" || it.state === "error") continue;
    const theirs = own?.(it);
    if (theirs) put({ key: it.id, ...theirs });
    else if (it.images?.length) for (const p of it.images) put({ key: `pic:${p.id}`, label: p.name ?? "Image", sub: "Image", pic: { ref: p.id, name: p.name } });
    else if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(it.name) && it.detail && !it.detail.startsWith("{"))
      put({ key: `file:${it.detail}`, label: it.detail.split(/[\\/]/).pop() ?? it.detail, sub: it.name === "Write" ? "Wrote" : "Edited", path: it.detail });
  }
  return [...out.values()].slice(-3);
}

const FileIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h4" />
  </svg>
);

/** An image's thumbnail on a glance card. */
function GlancePic({ pic }: { pic: Pic }) {
  const { folder } = useContext(PicsContext);
  const { url } = useImageUrl(pic.ref, folder, "md");
  return url ? <img src={url} alt="" draggable={false} /> : <span className="ck-glance__wait" />;
}

/** A glance: tapped, an image opens in the lightbox, a file where the app opens files, anything else shows the chat. */
function GlanceCard({ g, onChat }: { g: Glance; onChat: () => void }) {
  const ui = useUi();
  const pics = useContext(PicsContext);
  const open = () => (g.pic ? pics.open(g.pic) : g.path && ui.openPath ? ui.openPath(g.path) : onChat());
  return (
    <button type="button" className="ck-glance" title={g.path ?? g.label} onClick={open}>
      <span className="ck-glance__icon">{g.pic ? <GlancePic pic={g.pic} /> : (g.icon ?? <FileIcon />)}</span>
      <span className="ck-glance__words">
        {g.sub && <small>{g.sub}</small>}
        <span>{g.label}</span>
      </span>
    </button>
  );
}

/**
 * Voice mode over the whole chat, the way the Claude app has it: the orb, what's being said under it (theirs as
 * they talk, Claude's as it's read), and Mute and End. Tapping the orb while Claude talks cuts it off (or, held,
 * carries on). Background jobs circle the orb as dots in their colours, named at the top; the newest streaks the
 * smoke with its colour and shows its app's icon (ui.jobLook) frosted inside. What Claude did on the call (images,
 * files changed, the app's own: ui.glance) sits in cards over Mute and End. `onChat` shows the chat instead (voice
 * mode carries on, in a band over the box); `doing` is what Claude's at while it works. Inside PicsContext, for the
 * cards' images.
 */
export function VoiceStage({ voice, chat, doing, onChat }: { voice: VoiceMode; chat: ChatState; doing?: string; onChat: () => void }) {
  const { line } = useSpeaking();
  const { phase, muted } = voice;
  const yours = phase === "hearing" || phase === "transcribing" || phase === "sending";
  const ask = chat.asks[0];
  const block = chat.blocks?.[0];
  const choices = lettered(chat, voice.canReply);
  const caption = phase === "speaking" ? line : yours ? voice.words : phase === "listening" ? (ask?.title ?? block?.title ?? "") : "";
  const hint = yours && voice.words ? "" : phaseWord(phase, chat, muted, doing);
  const mood = phase === "transcribing" || phase === "sending" || phase === "waiting" ? "thinking" : phase;
  const level = () => (phase === "speaking" ? speaker.level : phase === "listening" || phase === "hearing" || phase === "held" ? voice.level.current : 0);
  const ui = useUi();
  const jobs = (chat.jobs ?? []).filter((j) => j.kind !== "scheduled").map((job) => {
    const look = ui.jobLook?.(job, chat);
    return { job, icon: look?.icon, color: look?.color ?? jobColor(job.id) };
  });
  const newest = jobs.filter((j) => !j.job.ended).at(-1);
  const glances = useMemo(() => glancesOf(chat.items, voice.since, ui.glance), [chat.items, voice.since, ui.glance]);
  return (
    <div className={`ck-stage is-${mood}${muted ? " is-muted" : ""}${choices ? " has-choices" : ""}`} role="region" aria-label="Voice mode">
      <div className="ck-stagetop">
        {jobs.length > 0 && (
          <ul className="ck-joblegend" aria-label="Background jobs">
            {jobs.map(({ job, color }) => (
              <li key={job.id} className={job.ended ? `is-${job.ended}` : undefined} style={{ "--ck-dot": color } as CSSProperties}>
                <i aria-hidden="true" />
                <span>{job.title}</span>
              </li>
            ))}
          </ul>
        )}
        <span className="ck-grow" />
        <button type="button" className="ck-iconbtn" aria-label="Show the chat" title="Show the chat" onClick={onChat}>
          <ChatIcon />
        </button>
      </div>
      <div className="ck-stagemid">
        <button
          type="button"
          className="ck-orbbtn"
          aria-label={phase === "held" ? "Go on" : "Cut in"}
          title={phase === "speaking" ? "Cut in" : phase === "held" ? "Go on" : undefined}
          disabled={phase !== "speaking" && phase !== "held"}
          onClick={phase === "held" ? voice.goOn : voice.skip}
        >
          <Orb level={level} mood={muted ? "muted" : mood === "off" || mood === "held" ? "listening" : mood} tint={newest?.color} />
          {newest?.icon && (
            <span key={newest.job.id} className="ck-orbicon" aria-hidden="true">
              {newest.icon}
            </span>
          )}
          {jobs.length > 0 && (
            <span className="ck-jobring" aria-hidden="true">
              {jobs.map(({ job, color }, i) => (
                <span key={job.id} className="ck-jobarm" style={{ "--ck-at": `${(i / jobs.length) * 360}deg` } as CSSProperties}>
                  <i className={`ck-jobdot${job.ended ? ` is-${job.ended}` : ""}`} style={{ "--ck-dot": color } as CSSProperties} />
                </span>
              ))}
            </span>
          )}
        </button>
        <p className={`ck-stagecap${yours ? " is-you" : ""}`} aria-live="polite">
          {caption}
        </p>
        <p className="ck-stagehint">{hint}</p>
        {choices ? (
          <div className="ck-stagechoices" role="group" aria-label={choices.title ?? "Choices"}>
            {choices.options.map((o) => (
              <button key={o.letter} type="button" className="ck-stagechoice" onClick={() => void voice.choose(choices, o)}>
                <span className="ck-stageletter">{o.letter}</span>
                <span>{o.label}</span>
              </button>
            ))}
          </div>
        ) : (
          block && (
            <button type="button" className="ck-chip" onClick={onChat}>
              Show me
            </button>
          )
        )}
      </div>
      {glances.length > 0 && (
        <div className="ck-glances">
          {glances.map((g) => (
            <GlanceCard key={g.key} g={g} onChat={onChat} />
          ))}
        </div>
      )}
      <div className="ck-stagectl">
        <button type="button" className={`ck-roundbtn${muted ? " is-muted" : ""}`} aria-label={muted ? "Unmute" : "Mute"} aria-pressed={muted} title={muted ? "Unmute" : "Mute"} onClick={voice.toggleMute}>
          {muted ? <MicOffIcon size={22} /> : <MicIcon size={22} />}
        </button>
        <button type="button" className="ck-roundbtn is-end" aria-label="End voice mode" title="End" onClick={voice.end}>
          <EndIcon size={22} />
        </button>
      </div>
    </div>
  );
}
