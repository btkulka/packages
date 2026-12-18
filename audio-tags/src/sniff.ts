import { open } from "node:fs/promises";

// What a file really is, from its first bytes. A store's URL or a filename can say
// ".aiff" for a WAV, or nothing at all; the bytes cannot.

export type SniffedExt = "wav" | "aiff" | "aifc" | "flac" | "ogg" | "mp3" | "m4a" | "zip" | "rar";

export interface SniffedFormat {
  /** Extension to save under, or null when the bytes are not a known container. */
  ext: SniffedExt | null;
  /** null when the container alone cannot say (an .m4a may be AAC or ALAC; an archive is neither). */
  lossless: boolean | null;
}

const ascii = (buf: Uint8Array, from: number, to: number) => String.fromCharCode(...buf.subarray(from, Math.min(to, buf.length)));

/** The ID3v2 tag's length from its header, or 0. */
function id3Len(buf: Uint8Array): number {
  if (buf.length < 10 || ascii(buf, 0, 3) !== "ID3") return 0;
  return 10 + (((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f)) + (buf[5] & 0x10 ? 10 : 0);
}

/**
 * Format from the first bytes (16 are enough; more lets an ID3-prefixed FLAC be told
 * from an MP3). Audio containers, plus ZIP and RAR so a download that is an archive is
 * recognised as one.
 */
export function sniffFormat(buf: Uint8Array): SniffedFormat {
  const s4 = ascii(buf, 0, 4);
  const s8 = ascii(buf, 8, 12);
  if ((s4 === "RIFF" || s4 === "RF64") && s8 === "WAVE") return { ext: "wav", lossless: true };
  if (s4 === "FORM" && (s8 === "AIFF" || s8 === "AIFC")) return { ext: s8 === "AIFC" ? "aifc" : "aiff", lossless: true };
  if (s4 === "fLaC") return { ext: "flac", lossless: true };
  if (s4 === "OggS") return { ext: "ogg", lossless: false };
  if (s4.startsWith("ID3")) {
    const n = id3Len(buf);
    if (n && buf.length >= n + 4 && ascii(buf, n, n + 4) === "fLaC") return { ext: "flac", lossless: true };
    return { ext: "mp3", lossless: false };
  }
  // An MPEG audio frame sync with the Layer III bits.
  if (buf[0] === 0xff && (buf[1] & 0xe6) === 0xe2) return { ext: "mp3", lossless: false };
  if (ascii(buf, 4, 8) === "ftyp") return { ext: "m4a", lossless: null };
  if (s4.startsWith("PK")) return { ext: "zip", lossless: null };
  if (s4 === "Rar!") return { ext: "rar", lossless: null };
  return { ext: null, lossless: null };
}

/** sniffFormat for audio only: an archive (or anything else) is `{ ext: null }`. */
export function sniffAudio(buf: Uint8Array): SniffedFormat {
  const s = sniffFormat(buf);
  return s.ext === "zip" || s.ext === "rar" ? { ext: null, lossless: null } : s;
}

const TYPE_EXT: Record<string, string> = {
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav",
  "audio/aiff": "aiff", "audio/x-aiff": "aiff",
  "audio/flac": "flac", "audio/x-flac": "flac",
  "audio/mpeg": "mp3", "audio/mp3": "mp3",
  "audio/mp4": "m4a", "audio/x-m4a": "m4a",
};

/**
 * Extension from a download URL's path (signed URLs end in a query string, so matching
 * the whole URL never sees it), else from the Content-Type.
 */
export function extFromUrlOrType(url: string, contentType?: string | null): string | null {
  try {
    const m = new URL(url).pathname.match(/\.(wav|aiff?|aifc|flac|mp3|m4a)$/i);
    if (m) return m[1].toLowerCase() === "aif" ? "aiff" : m[1].toLowerCase();
  } catch {
    /* not a URL */
  }
  const type = (contentType || "").split(";")[0].trim().toLowerCase();
  return TYPE_EXT[type] ?? null;
}

/** Read the first bytes of a file and sniff them. */
export async function sniffFile(file: string, bytes = 4096): Promise<SniffedFormat> {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return sniffFormat(buf.subarray(0, bytesRead));
  } finally {
    await fh.close();
  }
}
