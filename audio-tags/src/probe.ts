// What a file's headers say about it: an image's size, and an audio file's duration,
// sample rate, bit depth and channels. Every format here states these in a header, so
// reading them is arithmetic. The buffer probes take a window from the start of the
// file; probeAudioFile seeks for what lies past it (a moov atom at the end of an MP4,
// the first MPEG frame behind a big ID3 tag).

import { openReader, str, type SeekReader } from "./bytes.js";

export interface ImageSize {
  width: number;
  height: number;
}

export interface AudioProbe {
  format?: "wav" | "aiff" | "aifc" | "flac" | "mp3" | "mp4";
  duration_seconds?: number | null;
  sample_rate?: number;
  bit_depth?: number;
  channels?: number;
  bitrate_kbps?: number;
}

/** PNG, JPEG, GIF and WebP state their size in the first bytes. Anything else is null. */
export function imageSize(buf: Buffer): ImageSize | null {
  if (buf.length < 24) return null;
  // PNG: IHDR is always the first chunk, width and height big-endian at 16 and 20.
  if (buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  // GIF: logical screen descriptor, little-endian at 6 and 8.
  if (str(buf, 0, 3) === "GIF") return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  // WebP: three flavours, all inside a RIFF container.
  if (str(buf, 0, 4) === "RIFF" && str(buf, 8, 12) === "WEBP") {
    const tag = str(buf, 12, 16);
    if (tag === "VP8X" && buf.length >= 30) return { width: (buf.readUIntLE(24, 3) & 0xffffff) + 1, height: (buf.readUIntLE(27, 3) & 0xffffff) + 1 };
    if (tag === "VP8 " && buf.length >= 30) return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (tag === "VP8L" && buf.length >= 25) {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  // JPEG: walk the markers to the start-of-frame; everything before it is a
  // length-prefixed segment to step over.
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const m = buf[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) {
        i += m === 0xff ? 1 : 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      // SOF0-3, 5-7, 9-11, 13-15. The gaps are DHT, JPG and DAC, which are not frames.
      const sof = m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m);
      if (sof) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      if (m === 0xda) break;
      if (len < 2) break;
      i += 2 + len;
    }
  }
  return null;
}

/** An 80-bit IEEE extended float, which is how AIFF stores a sample rate. */
export function extendedFloat(buf: Buffer, off: number): number {
  const expon = ((buf[off] & 0x7f) << 8) | buf[off + 1];
  const hi = buf.readUInt32BE(off + 2);
  const lo = buf.readUInt32BE(off + 6);
  if (expon === 0 && hi === 0 && lo === 0) return 0;
  const v = (hi * 2 ** 32 + lo) * 2 ** (expon - 16383 - 63);
  return buf[off] & 0x80 ? -v : v;
}

/** RIFF/WAVE (and RF64, whose sizes live in ds64). fmt gives the shape, data the length. */
export function probeWav(buf: Buffer): AudioProbe | null {
  const sig = str(buf, 0, 4);
  if ((sig !== "RIFF" && sig !== "RF64") || str(buf, 8, 12) !== "WAVE") return null;
  const out: AudioProbe = { format: "wav" };
  let byteRate = 0;
  let dataBytes = 0;
  let ds64Data = 0;
  let i = 12;
  while (i + 8 <= buf.length) {
    const id = str(buf, i, i + 4);
    const size = buf.readUInt32LE(i + 4);
    if (id === "ds64" && i + 24 <= buf.length) {
      ds64Data = Number(buf.readBigUInt64LE(i + 16));
    } else if (id === "fmt " && i + 24 <= buf.length) {
      out.channels = buf.readUInt16LE(i + 10);
      out.sample_rate = buf.readUInt32LE(i + 12);
      byteRate = buf.readUInt32LE(i + 16);
      out.bit_depth = buf.readUInt16LE(i + 22);
    } else if (id === "data") {
      dataBytes = size === 0xffffffff && ds64Data ? ds64Data : size;
      break; // the audio starts here; nothing past it is a header
    }
    i += 8 + size + (size % 2);
  }
  if (dataBytes && byteRate) out.duration_seconds = dataBytes / byteRate;
  return Object.keys(out).length > 1 ? out : null;
}

/** FORM/AIFF or AIFC. COMM carries the frame count, so the duration is exact. */
export function probeAiff(buf: Buffer): AudioProbe | null {
  if (str(buf, 0, 4) !== "FORM") return null;
  const form = str(buf, 8, 12);
  if (form !== "AIFF" && form !== "AIFC") return null;
  let i = 12;
  while (i + 8 <= buf.length) {
    const id = str(buf, i, i + 4);
    const size = buf.readUInt32BE(i + 4);
    if (id === "COMM" && i + 26 <= buf.length) {
      const channels = buf.readUInt16BE(i + 8);
      const frames = buf.readUInt32BE(i + 10);
      const bits = buf.readUInt16BE(i + 14);
      const rate = extendedFloat(buf, i + 16);
      return { format: form === "AIFC" ? "aifc" : "aiff", channels, bit_depth: bits, sample_rate: Math.round(rate), duration_seconds: rate ? frames / rate : null };
    }
    i += 8 + size + (size % 2);
  }
  return null;
}

/** fLaC STREAMINFO: a bit-packed block. A stray ID3 tag in front is stepped over. */
export function probeFlac(buf: Buffer): AudioProbe | null {
  let o = 0;
  if (str(buf, 0, 3) === "ID3" && buf.length >= 10) o = id3Span(buf);
  if (str(buf, o, o + 4) !== "fLaC") return null;
  if ((buf[o + 4] & 0x7f) !== 0 || buf.length < o + 42) return null; // first block must be STREAMINFO
  const b = buf.subarray(o + 8);
  const sample_rate = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
  const channels = ((b[12] >> 1) & 0x07) + 1;
  const bit_depth = (((b[12] & 0x01) << 4) | (b[13] >> 4)) + 1;
  const total = (b[13] & 0x0f) * 2 ** 32 + b.readUInt32BE(14);
  return { format: "flac", sample_rate, channels, bit_depth, duration_seconds: sample_rate ? total / sample_rate : null };
}

const MPEG_RATES: Record<number, Record<number, number[]>> = {
  // [version][layer] -> kbit/s by the header's 4-bit index. Keyed by layer NUMBER.
  1: {
    1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  },
  2: {
    1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  },
};
const MPEG_SR: Record<string, number[]> = { "1": [44100, 48000, 32000], "2": [22050, 24000, 16000], "2.5": [11025, 12000, 8000] };

function id3Span(buf: Buffer): number {
  if (str(buf, 0, 3) !== "ID3" || buf.length < 10) return 0;
  return 10 + (((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f)) + (buf[5] & 0x10 ? 10 : 0);
}

/**
 * MPEG audio. The duration comes from a Xing/Info frame count (VBR) or from the first
 * frame's bitrate (exact for CBR). `audioBytes` is the file's size, or better, the size
 * without an ID3v1 tail. `start` is where to look for the first frame (after ID3v2).
 */
export function probeMp3(buf: Buffer, audioBytes: number, start?: number): AudioProbe | null {
  let i = start ?? id3Span(buf);
  for (; i + 4 < buf.length; i++) {
    if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) continue;
    const verBits = (buf[i + 1] >> 3) & 0x03;
    const version = verBits === 3 ? 1 : verBits === 2 ? 2 : verBits === 0 ? 2.5 : null;
    const layer = 4 - ((buf[i + 1] >> 1) & 0x03);
    if (!version || layer > 3 || layer < 1) continue;
    const rates = MPEG_RATES[version === 2.5 ? 2 : version][layer];
    const kbps = rates && rates[(buf[i + 2] >> 4) & 0x0f];
    const sample_rate = MPEG_SR[String(version)][(buf[i + 2] >> 2) & 0x03];
    if (!kbps || !sample_rate) continue;
    const channels = ((buf[i + 3] >> 6) & 0x03) === 3 ? 1 : 2;
    const win = str(buf, i, Math.min(buf.length, i + 200));
    const x = Math.max(win.indexOf("Xing"), win.indexOf("Info"));
    if (x >= 0 && i + x + 12 <= buf.length) {
      const flags = buf.readUInt32BE(i + x + 4);
      if (flags & 1) {
        const frames = buf.readUInt32BE(i + x + 8);
        const perFrame = layer === 1 ? 384 : version === 1 ? 1152 : 576;
        return { format: "mp3", sample_rate, channels, bitrate_kbps: kbps, duration_seconds: (frames * perFrame) / sample_rate };
      }
    }
    return { format: "mp3", sample_rate, channels, bitrate_kbps: kbps, duration_seconds: ((audioBytes - i) * 8) / (kbps * 1000) };
  }
  return null;
}

/** mvhd inside a moov buffer (the moov box's body). */
function mvhdDuration(buf: Buffer, start: number, end: number): AudioProbe | null {
  const mvhd = findBox(buf, start, end, "mvhd");
  if (!mvhd || mvhd.at + 32 > buf.length) return null;
  const version = buf[mvhd.at];
  const o = mvhd.at + 4;
  const timescale = version === 1 ? buf.readUInt32BE(o + 16) : buf.readUInt32BE(o + 8);
  const duration = version === 1 ? Number(buf.readBigUInt64BE(o + 20)) : buf.readUInt32BE(o + 12);
  return timescale ? { format: "mp4", duration_seconds: duration / timescale } : null;
}

export function findBox(buf: Buffer, start: number, end: number, want: string): { at: number; end: number } | null {
  let i = start;
  while (i + 8 <= end) {
    const size = buf.readUInt32BE(i);
    const type = str(buf, i + 4, i + 8);
    if (type === want) return { at: i + 8, end: size > 1 ? Math.min(i + size, end) : end };
    if (size < 8) return null;
    i += size;
  }
  return null;
}

/** MP4/M4A/QuickTime: moov → mvhd. Only the window is walked; probeAudioFile seeks. */
export function probeMp4(buf: Buffer): AudioProbe | null {
  const moov = findBox(buf, 0, buf.length, "moov");
  if (!moov) return null;
  return mvhdDuration(buf, moov.at, moov.end);
}

/** Every audio probe in turn over a header window. `fileBytes` is for MP3's CBR estimate. */
export function probeAudio(head: Buffer, fileBytes: number = head.length): AudioProbe | null {
  try {
    return probeWav(head) || probeAiff(head) || probeFlac(head) || probeMp4(head) || probeMp3(head, fileBytes);
  } catch {
    return null; // a truncated or malformed header is not a reason to throw
  }
}

const HEAD = 1 << 20;

/** The top-level moov box of an MP4, found by seeking, so one at the end is found too. */
function mp4Moov(r: SeekReader): Buffer | null {
  let i = 0;
  while (i + 8 <= r.size) {
    const h = r.read(i, 16);
    let size = h.readUInt32BE(0);
    let hdr = 8;
    if (size === 1 && h.length >= 16) {
      size = Number(h.readBigUInt64BE(8));
      hdr = 16;
    } else if (size === 0) size = r.size - i;
    if (size < hdr) return null;
    if (str(h, 4, 8) === "moov") return r.read(i + hdr, size - hdr);
    i += size;
  }
  return null;
}

/**
 * Duration and format of an audio file on disk. Reads the first megabyte, then seeks
 * where that is not enough: past a large ID3 tag to the first MPEG frame, to a moov
 * atom after the audio. Never throws for a file it does not understand: null.
 */
export function probeAudioFile(file: string): AudioProbe | null {
  const r = openReader(file);
  try {
    const head = r.read(0, HEAD);
    const sig = str(head, 0, 4);
    if (sig === "RIFF" || sig === "RF64") return safe(() => probeWav(head));
    if (sig === "FORM") return safe(() => probeAiff(head));
    if (str(head, 4, 8) === "ftyp") {
      return safe(() => {
        const moov = mp4Moov(r);
        return moov ? mvhdDuration(moov, 0, moov.length) : null;
      });
    }
    const span = id3Span(head);
    const after = span ? r.read(span, HEAD) : head;
    if (str(after, 0, 4) === "fLaC") return safe(() => probeFlac(after));
    let end = r.size;
    if (end >= 128 && str(r.read(end - 128, 3), 0, 3) === "TAG") end -= 128;
    return safe(() => {
      const p = probeMp3(after, end - (span || 0), 0);
      return p;
    });
  } finally {
    r.close();
  }
}

function safe<T>(fn: () => T | null): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}
