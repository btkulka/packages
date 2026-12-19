import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { rms, speechWav, Vad } from "../audio.js";
import { speakable, speechChunks } from "../speech.js";
import type { ChatState, ClaudeTransport, ScreenContext } from "../types.js";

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

/** The mic, open: each frame of its sound, with how loud it is, to `onFrame`. close() lets it go (the system's mic light goes off). */
export class Mic {
  onFrame?: (frame: Float32Array, level: number) => void;
  /** The latest frame's level, for a meter. */
  level = 0;
  readonly rate: number;
  readonly frameMs: number;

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
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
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

/** What's being read aloud: `id` is a reply's, for its button. */
export interface SpeakState {
  speaking: boolean;
  id?: string;
}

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

  get state() {
    return this.snap;
  }
  subscribe = (cb: () => void) => {
    this.subs.add(cb);
    return () => void this.subs.delete(cb);
  };
  private set(s: SpeakState) {
    if (s.speaking === this.snap.speaking && s.id === this.snap.id) return;
    this.snap = s;
    this.subs.forEach((cb) => cb());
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
    this.cut?.();
    this.set({ speaking: false });
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    const gen = this.gen;
    while (this.jobs.length && gen === this.gen) {
      const job = this.jobs.shift()!;
      this.set({ speaking: true, id: job.o.id });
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
    const { transport: t, host, chat, voice } = job.o;
    if (host && t?.speak) {
      // The host's voice, a few sentences at a time (so the first are heard soon), the next made while this one plays.
      const parts = speechChunks(job.text, 280);
      let next = t.speak(parts[0], chat);
      for (let i = 0; i < parts.length; i++) {
        const audio = await next;
        if (gen !== this.gen) return;
        if (i + 1 < parts.length) next = t.speak(parts[i + 1], chat);
        await this.play(audio.bytes, audio.type, gen);
        if (gen !== this.gen) return;
      }
      return;
    }
    if (typeof speechSynthesis === "undefined") throw new Error("There's no voice here to read it aloud.");
    const voices = await browserVoices();
    const v = pickVoice(voices, voice?.name);
    // A sentence or two at a time: the browser's voice cuts a long one off.
    for (const piece of speechChunks(job.text)) {
      if (gen !== this.gen) return;
      await this.utter(piece, v, voice?.rate ?? 1.05);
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
      const a = new Audio(url);
      this.audio = a;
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
      a.play().catch((e: unknown) => {
        URL.revokeObjectURL(url);
        reject(e);
      });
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

export type VoicePhase = "off" | "starting" | "listening" | "hearing" | "transcribing" | "sending" | "waiting" | "speaking" | "paused";

/** What goes with each message said in voice mode, so Claude answers in a way that reads aloud well. */
export const VOICE_CONTEXT: ScreenContext = {
  id: "ck-voice",
  label: "Voice",
  always: true,
  text: "This message was spoken and transcribed (expect sound-alike words), and your reply will be read aloud. Answer in short spoken sentences: no tables, code blocks or long lists unless asked; say what you did or found and leave the detail in the chat. Ask at most one question at a time.",
};

const YES = /^(yes|yeah|yep|sure|ok(ay)?|allow( it)?|go( ahead)?|do it|approve(d)?)\b/i;
const NO = /^(no|nope|nah|deny|don'?t|stop|cancel|reject)\b/i;

/** Waits this long after a reply's read before listening again, so the end of it isn't heard as the person. */
const AFTER_SPEAKING_MS = 350;

/**
 * Voice mode: listens, and each thing said (once they pause) is transcribed and sent; each reply is read aloud as
 * it lands, then it listens again. An ask is read out and answered with yes or no; a waiting block is read out and
 * answered in words. The mic doesn't listen while Claude works or speaks, so it doesn't hear itself.
 */
export function useVoiceMode(o: {
  transport: ClaudeTransport;
  chat: ChatState;
  /** Sends what was said, as the composer would (with the page's chips), and VOICE_CONTEXT. */
  send: (text: string) => Promise<void>;
  hostSpeaks: boolean;
  voice?: VoicePick;
  onError: (message: string) => void;
}) {
  const [phase, setPhaseState] = useState<VoicePhase>("off");
  const phaseRef = useRef<VoicePhase>("off");
  const level = useRef(0);
  const mic = useRef<Mic | undefined>(undefined);
  const vad = useRef<Vad | undefined>(undefined);
  const frames = useRef<Float32Array[]>([]);
  const preroll = useRef<Float32Array[]>([]);
  /** Replies already read (or there before voice mode began), asks and blocks already said. */
  const said = useRef(new Set<string>());
  const opts = useRef(o);
  opts.current = o;
  // What's heard so far, as they talk; then what was heard, until it's sent.
  const live = useLiveWords((data) => opts.current.transport.transcribe!({ data, type: "audio/wav" }, opts.current.chat.id));

  const setPhase = (p: VoicePhase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const working = (c: ChatState) => c.status === "working" || c.status === "starting";
  const sayOpts = () => ({ transport: opts.current.transport, host: opts.current.hostSpeaks, chat: opts.current.chat.id, voice: opts.current.voice, onError: (e: unknown) => opts.current.onError(e instanceof Error ? e.message : String(e)) });

  /** Listening again, once what's being read is done and Claude isn't working. */
  const settle = useCallback(() => {
    const p = phaseRef.current;
    if (p === "off" || p === "paused" || p === "transcribing" || p === "sending") return;
    if (speaker.state.speaking) return setPhase("speaking");
    if (working(opts.current.chat) && !opts.current.chat.blocks?.length && !opts.current.chat.asks.length) return setPhase("waiting");
    if (p !== "listening" && p !== "hearing") {
      setPhase("waiting");
      setTimeout(() => {
        if (phaseRef.current !== "waiting" || speaker.state.speaking) return;
        vad.current?.reset();
        frames.current = [];
        setPhase("listening");
      }, AFTER_SPEAKING_MS);
    }
  }, []);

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
    if (!text) return setPhase("listening");
    const ask = opts.current.chat.asks[0];
    if (ask) {
      live.set("");
      // An ask waits on yes or no.
      const yes = YES.test(text);
      if (yes || NO.test(text)) {
        setPhase("waiting");
        await t.answer(ask.id, yes ? "allow" : "deny").catch((e: unknown) => opts.current.onError(String(e)));
        return settle();
      }
      void speaker.say("Say yes to allow it, or no.", sayOpts());
      return setPhase("speaking");
    }
    setPhase("sending");
    try {
      await opts.current.send(text);
      setPhase("waiting");
    } catch (e) {
      opts.current.onError(e instanceof Error ? e.message : String(e));
      setPhase("listening");
    } finally {
      live.set("");
    }
  };

  const onFrame = (frame: Float32Array, l: number) => {
    level.current = l;
    const p = phaseRef.current;
    const m = mic.current;
    const v = vad.current;
    if (!m || !v || (p !== "listening" && p !== "hearing")) return;
    const r = v.push(l);
    if (r === "start") {
      frames.current = [...preroll.current, frame];
      setPhase("hearing");
      live.run(() => (phaseRef.current === "hearing" && mic.current === m ? { frames: frames.current.slice(), rate: m.rate } : undefined));
    } else if (v.speaking) frames.current.push(frame);
    else {
      // A little of what came before, so the first word isn't clipped.
      preroll.current.push(frame);
      if (preroll.current.length > 8) preroll.current.shift();
    }
    if (r === "end" || r === "max") {
      const clip = frames.current;
      frames.current = [];
      preroll.current = [];
      if ((clip.length * m.frameMs) < MIN_CLIP_MS + 1100) {
        live.set("");
        return setPhase("listening");
      }
      void heard(clip, m.rate);
    }
  };

  const end = useCallback(() => {
    mic.current?.close();
    mic.current = undefined;
    vad.current = undefined;
    frames.current = [];
    level.current = 0;
    live.set("");
    if (phaseRef.current !== "off") speaker.stop();
    setPhase("off");
  }, []);

  const start = useCallback(async () => {
    if (phaseRef.current !== "off" || !opts.current.transport.transcribe) return;
    setPhase("starting");
    void opts.current.transport.warmVoice?.().catch(() => undefined);
    // What's there already isn't read out.
    said.current = new Set(opts.current.chat.items.filter((i) => i.kind === "claude").map((i) => i.id));
    opts.current.chat.asks.forEach((a) => said.current.add(a.id));
    opts.current.chat.blocks?.forEach((b) => said.current.add(b.id));
    try {
      const m = await Mic.open();
      if ((phaseRef.current as VoicePhase) !== "starting") return m.close();
      mic.current = m;
      vad.current = new Vad({ frameMs: m.frameMs });
      m.onFrame = onFrame;
      setPhase(working(opts.current.chat) ? "waiting" : "listening");
    } catch (e) {
      setPhase("off");
      opts.current.onError(micError(e));
    }
  }, []);

  const pause = useCallback(() => {
    if (phaseRef.current === "off") return;
    speaker.stop();
    frames.current = [];
    live.set("");
    setPhase("paused");
  }, []);
  const resume = useCallback(() => {
    if (phaseRef.current !== "paused") return;
    vad.current?.reset();
    setPhase(working(opts.current.chat) ? "waiting" : "listening");
  }, []);
  /** Stops what's being read, and listens. */
  const skip = useCallback(() => {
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
    if (p === "off" || p === "starting" || p === "paused") return;
    const s = sayOpts();
    for (const it of chat.items)
      if (it.kind === "claude" && !said.current.has(it.id)) {
        said.current.add(it.id);
        void speaker.say(it.text, { ...s, id: it.id }, true);
      }
    for (const a of chat.asks)
      if (!said.current.has(a.id)) {
        said.current.add(a.id);
        void speaker.say(`${a.title}. Say yes to allow it, or no.`, s, true);
      }
    for (const b of chat.blocks ?? [])
      if (!said.current.has(b.id)) {
        said.current.add(b.id);
        const options = (b.props as { options?: { label?: string }[] } | undefined)?.options?.map((x) => x.label).filter(Boolean) ?? [];
        void speaker.say([b.title ?? "Claude's asking you something on screen.", options.length ? `The options are ${options.join(", ")}.` : ""].join(" "), s, true);
      }
    if (chat.status === "error" && !said.current.has(`error:${chat.error}`)) {
      said.current.add(`error:${chat.error}`);
      void speaker.say("Claude Code stopped. It's in the chat.", s, true);
    }
    settle();
  }, [chat.items, chat.asks, chat.blocks, chat.status]);

  // Done reading: listening again (or waiting on Claude).
  const speaking = useSpeaking().speaking;
  useEffect(() => {
    if (speaking) {
      if (phaseRef.current === "waiting" || phaseRef.current === "listening") setPhase("speaking");
    } else if (phaseRef.current === "speaking") settle();
  }, [speaking]);

  // Another chat, or the chat gone: voice mode ends.
  useEffect(() => end, [o.chat.id]);

  return { phase, level, words: live.words, start, end, pause, resume, skip };
}

/** Voice mode's state, as a line under it. */
export function phaseWord(phase: VoicePhase, chat: ChatState): string {
  switch (phase) {
    case "starting":
      return "Opening the mic…";
    case "listening":
      return chat.asks.length ? "Say yes or no" : chat.blocks?.length ? "Say your answer" : "Listening: just talk";
    case "hearing":
      return "Hearing you…";
    case "transcribing":
      return "Writing it down…";
    case "sending":
      return "Sending…";
    case "waiting":
      return `${chat.activity ?? "Claude's working"}…`;
    case "speaking":
      return "Reading the reply";
    case "paused":
      return "Paused";
    default:
      return "";
  }
}
