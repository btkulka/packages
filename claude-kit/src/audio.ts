// The mic's sound as the host's voice takes it: 16 kHz mono WAV, and when
// someone starts and stops talking (voice mode). No DOM here, so it's tested
// in Node; react/voice.tsx feeds it the mic's frames.

/** The rate whisper (and most speech to text) wants. */
export const SPEECH_RATE = 16_000;

/** How loud a frame is: its root mean square, 0 (silence) to 1. */
export function rms(frame: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  return frame.length ? Math.sqrt(sum / frame.length) : 0;
}

/** Frames end to end. */
export function joinFrames(frames: Float32Array[]): Float32Array {
  const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
  let at = 0;
  for (const f of frames) {
    out.set(f, at);
    at += f.length;
  }
  return out;
}

/** Sound at `from` Hz as `to` Hz: each sample the average of the ones it stands for (a box filter, so higher sounds don't fold down into speech). */
export function downsample(input: Float32Array, from: number, to = SPEECH_RATE): Float32Array {
  if (from === to) return input;
  if (from < to) throw new Error(`Can't take ${from} Hz up to ${to} Hz.`);
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = i * ratio;
    const end = Math.min(input.length, start + ratio);
    let sum = 0;
    let n = 0;
    for (let j = Math.floor(start); j < end; j++) {
      sum += input[j];
      n++;
    }
    out[i] = n ? sum / n : 0;
  }
  return out;
}

/** Mono samples (-1 to 1) as a 16-bit PCM WAV file. */
export function wavBytes(samples: Float32Array, rate = SPEECH_RATE): Uint8Array {
  const data = samples.length * 2;
  const buf = new ArrayBuffer(44 + data);
  const v = new DataView(buf);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  v.setUint32(4, 36 + data, true);
  text(8, "WAVE");
  text(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, data, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

/** A recording at the mic's rate as what the host's voice takes: 16 kHz mono WAV. */
export const speechWav = (frames: Float32Array[], rate: number) => wavBytes(downsample(joinFrames(frames), rate));

export interface VadOptions {
  /** How long each frame pushed is, in ms. */
  frameMs: number;
  /** Talking is louder than this, whatever the room: 0.012. */
  minLevel?: number;
  /** …and this many times the room's own noise: 3. */
  overNoise?: number;
  /** Loud this long is someone starting to talk: 120 ms. */
  startMs?: number;
  /** Quiet this long after is them done: 1100 ms. */
  endMs?: number;
  /** Talking longer than this is cut there: 60 s. */
  maxMs?: number;
}

/**
 * When someone starts and stops talking, from each frame's loudness (rms): "start" once it's been loud for a
 * moment, "end" once it's been quiet for a while after, "max" when they've gone on too long. The room's noise
 * is learned while nobody talks, so a fan or a hum isn't speech.
 */
export class Vad {
  private readonly o: Required<VadOptions>;
  private noise = 0.004;
  private loud = 0;
  private quiet = 0;
  private length = 0;
  speaking = false;

  constructor(o: VadOptions) {
    this.o = { minLevel: 0.012, overNoise: 3, startMs: 120, endMs: 1100, maxMs: 60_000, ...o };
  }

  /** The level that counts as talking now. */
  get threshold() {
    return Math.max(this.o.minLevel, this.noise * this.o.overNoise);
  }

  push(level: number): "start" | "end" | "max" | undefined {
    const { frameMs } = this.o;
    const loud = level > this.threshold;
    if (!this.speaking) {
      // The room's noise follows the quiet frames, slowly.
      if (!loud) this.noise = this.noise * 0.95 + level * 0.05;
      this.loud = loud ? this.loud + frameMs : 0;
      if (this.loud >= this.o.startMs) {
        this.speaking = true;
        this.quiet = 0;
        this.length = this.loud;
        return "start";
      }
      return undefined;
    }
    this.length += frameMs;
    this.quiet = loud ? 0 : this.quiet + frameMs;
    if (this.quiet >= this.o.endMs) return this.stop("end");
    if (this.length >= this.o.maxMs) return this.stop("max");
    return undefined;
  }

  private stop<T extends "end" | "max">(why: T): T {
    this.speaking = false;
    this.loud = 0;
    this.quiet = 0;
    this.length = 0;
    return why;
  }

  /** Back to waiting for someone to talk (the room's noise is kept). */
  reset() {
    this.stop("end");
  }

  /** Someone's talking now (another Vad heard them start, over Claude's voice): from here it waits for them to stop. */
  begin() {
    this.speaking = true;
    this.loud = 0;
    this.quiet = 0;
    this.length = 0;
  }
}
