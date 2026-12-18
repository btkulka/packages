// Writing: a tagged copy of a WAV, AIFF, MP3 or FLAC. The audio bytes are carried to the
// byte; the copy carries the fields in the forms the readers that matter look for
// (ID3v2.3 for Rekordbox, Serato, Traktor, Windows and iTunes; a LIST INFO for older WAV
// tools; a Vorbis comment for FLAC), and frames this does not write are carried over.
//
// A copy is described as a plan: buffers to write and {start, end} ranges of the
// original to stream, with its length known before a byte is written. It is written to
// a temporary file beside the destination and renamed into place, so a failure never
// leaves a half-written file under the real name.

import * as fs from "node:fs";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import type { Writable } from "node:stream";
import { openReader, str, u32le, type SeekReader } from "./bytes.js";
import { blank, buildId3v1, buildId3v2, id3v2Length } from "./id3.js";
import { parseVorbisComments } from "./read.js";
import { sniffFormat } from "./sniff.js";
import { AIFF_TEXT } from "./vocab.js";
import type { Picture, TagFields } from "./types.js";

const FLAC_PADDING = 4096;

export type PlanPart = Buffer | { start: number; end: number };
export type TagPlan = { ok: true; format: TaggableFormat; parts: PlanPart[]; length: number } | { ok: false; reason: string };
export type TaggableFormat = "wav" | "aiff" | "mp3" | "flac";

export interface PlanOptions {
  /** A field present but blank (null or "") removes the old ID3 frames it maps to, instead of carrying them. */
  clearBlank?: boolean;
  /** Vorbis vendor string when the FLAC has none. Default "audio-tags". */
  vendor?: string;
}

// ---- building blocks ------------------------------------------------------------------------

/** A RIFF (little-endian) or IFF (`be`) chunk: id, size, body, and a pad byte when odd. */
export function chunk(id: string, body: Buffer, be = false): Buffer {
  const h = Buffer.alloc(8);
  h.write(id, 0, 4, "latin1");
  if (be) h.writeUInt32BE(body.length, 4);
  else h.writeUInt32LE(body.length, 4);
  return Buffer.concat([h, body, body.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

/** A LIST INFO chunk for the fields. */
export function infoChunk(f: TagFields): Buffer {
  const subs: Buffer[] = [];
  const put = (id: string, v: unknown) => {
    if (!blank(v)) subs.push(chunk(id, Buffer.from(String(v).trim() + "\0", "utf8")));
  };
  put("INAM", f.title);
  put("IART", f.artist);
  put("IPRD", f.album);
  if (f.track_number) put("ITRK", f.track_total ? `${f.track_number}/${f.track_total}` : String(f.track_number));
  put("IGNR", f.genre);
  put("ICRD", f.date || f.year);
  put("ICMT", f.comment);
  put("ICOP", f.copyright);
  put("ISFT", f.software);
  return chunk("LIST", Buffer.concat([Buffer.from("INFO", "latin1"), ...subs]));
}

/** A Vorbis comment block body for the fields. */
export function vorbisComment(f: TagFields, vendor?: string | null): Buffer {
  const items: Buffer[] = [];
  const put = (k: string, v: unknown) => {
    if (!blank(v)) items.push(Buffer.from(`${k}=${String(v).trim()}`, "utf8"));
  };
  put("TITLE", f.title);
  put("VERSION", f.version);
  put("ARTIST", f.artist);
  put("ALBUMARTIST", f.album_artist);
  put("ALBUM", f.album);
  put("TRACKNUMBER", f.track_number);
  put("TRACKTOTAL", f.track_total);
  put("TOTALTRACKS", f.track_total);
  put("GENRE", f.genre);
  put("BPM", f.bpm);
  put("INITIALKEY", f.key);
  put("KEY", f.key);
  put("ISRC", f.isrc);
  put("COMPOSER", f.writers);
  put("PRODUCER", f.producers);
  put("PUBLISHER", f.publisher);
  put("LABEL", f.publisher);
  put("ORGANIZATION", f.publisher);
  put("REMIXER", f.remixer);
  put("ORIGINALARTIST", f.original_artist);
  put("DATE", f.date || f.year);
  put("YEAR", f.year);
  put("COMMENT", f.comment);
  put("COPYRIGHT", f.copyright);
  put("URL", f.url);
  put("CONTACT", f.artist_url);
  if (f.explicit) put("ITUNESADVISORY", "1");
  put("ENCODER", f.software);
  const vb = Buffer.from(vendor || "audio-tags", "utf8");
  const parts = [u32le(vb.length), vb, u32le(items.length)];
  for (const it of items) parts.push(u32le(it.length), it);
  return Buffer.concat(parts);
}

/** A FLAC PICTURE block body (front cover). */
export function flacPictureBlock(pic: Picture): Buffer {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const mime = Buffer.from(pic.mime, "latin1");
  return Buffer.concat([u32(3), u32(mime.length), mime, u32(0), u32(pic.width || 0), u32(pic.height || 0), u32(24), u32(0), u32(pic.data.length), pic.data]);
}

export function flacBlock(type: number, body: Buffer, last: boolean): Buffer {
  const h = Buffer.alloc(4);
  h[0] = (last ? 0x80 : 0) | type;
  h.writeUIntBE(body.length, 1, 3);
  return Buffer.concat([h, body]);
}

// ---- plans -----------------------------------------------------------------------------------------

function planWav(r: SeekReader, f: TagFields, pic: Picture | null, o: PlanOptions): TagPlan {
  const h = r.read(0, 12);
  const sig = str(h, 0, 4);
  if (sig === "RF64") return { ok: false, reason: "An RF64 WAV (over 4 GB) cannot be tagged here." };
  if (sig !== "RIFF" || str(h, 8, 12) !== "WAVE") return { ok: false, reason: "Not a RIFF WAVE file." };
  const parts: PlanPart[] = [];
  let total = 4;
  let carry: Buffer | null = null;
  let i = 12;
  while (i + 8 <= r.size) {
    const ch = r.read(i, 8);
    const id = str(ch, 0, 4);
    const size = ch.readUInt32LE(4);
    const padded = size + (size % 2);
    const end = Math.min(i + 8 + padded, r.size);
    const isId3 = id === "id3 " || id === "ID3 ";
    const isInfo = id === "LIST" && str(r.read(i + 8, 4), 0, 4) === "INFO";
    if (isId3) carry = carry || r.read(i + 8, size);
    if (!isId3 && !isInfo) {
      parts.push({ start: i, end });
      total += end - i;
      // The last chunk's pad byte is the one thing writers forget; put it back.
      if (i + 8 + padded - end === 1) {
        parts.push(Buffer.alloc(1));
        total += 1;
      }
    }
    i += 8 + padded;
  }
  const info = infoChunk(f);
  const id3 = chunk("id3 ", buildId3v2(f, pic, carry, o));
  parts.push(info, id3);
  total += info.length + id3.length;
  if (total + 8 > 0xffffffff) return { ok: false, reason: "The tagged copy would pass 4 GB, which a WAV cannot hold." };
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(total, 4);
  head.write("WAVE", 8, "latin1");
  return { ok: true, format: "wav", parts: [head, ...parts], length: total + 8 };
}

function planAiff(r: SeekReader, f: TagFields, pic: Picture | null, o: PlanOptions): TagPlan {
  const h = r.read(0, 12);
  const form = str(h, 8, 12);
  if (str(h, 0, 4) !== "FORM" || (form !== "AIFF" && form !== "AIFC")) return { ok: false, reason: "Not an AIFF file." };
  const parts: PlanPart[] = [];
  let total = 4;
  let carry: Buffer | null = null;
  let i = 12;
  while (i + 8 <= r.size) {
    const ch = r.read(i, 8);
    const id = str(ch, 0, 4);
    const size = ch.readUInt32BE(4);
    const padded = size + (size % 2);
    const end = Math.min(i + 8 + padded, r.size);
    const isId3 = id === "ID3 " || id === "id3 ";
    if (isId3) carry = carry || r.read(i + 8, size);
    if (!isId3 && !AIFF_TEXT[id]) {
      parts.push({ start: i, end });
      total += end - i;
      if (i + 8 + padded - end === 1) {
        parts.push(Buffer.alloc(1));
        total += 1;
      }
    }
    i += 8 + padded;
  }
  const text = (id: string, v: unknown) => {
    if (!blank(v)) {
      const c = chunk(id, Buffer.from(String(v).trim(), "utf8"), true);
      parts.push(c);
      total += c.length;
    }
  };
  text("NAME", f.title);
  text("AUTH", f.artist);
  text("ANNO", f.comment);
  text("(c) ", f.copyright);
  const id3 = chunk("ID3 ", buildId3v2(f, pic, carry, o), true);
  parts.push(id3);
  total += id3.length;
  if (total + 8 > 0xffffffff) return { ok: false, reason: "The tagged copy would pass 4 GB, which an AIFF cannot hold." };
  const head = Buffer.alloc(12);
  head.write("FORM", 0, "latin1");
  head.writeUInt32BE(total, 4);
  head.write(form, 8, "latin1");
  return { ok: true, format: "aiff", parts: [head, ...parts], length: total + 8 };
}

function planMp3(r: SeekReader, f: TagFields, pic: Picture | null, o: PlanOptions): TagPlan {
  const len = id3v2Length(r.read(0, 10));
  const carry = len ? r.read(0, len) : null;
  let end = r.size;
  if (end - len >= 128 && str(r.read(end - 128, 3), 0, 3) === "TAG") end -= 128;
  const tag = buildId3v2(f, pic, carry, o);
  const v1 = buildId3v1(f);
  return { ok: true, format: "mp3", parts: [tag, { start: len, end }, v1], length: tag.length + (end - len) + 128 };
}

function planFlac(r: SeekReader, f: TagFields, pic: Picture | null, o: PlanOptions): TagPlan {
  let i = id3v2Length(r.read(0, 10)); // a stray ID3 tag in front of a FLAC goes; the comment block is the tag
  if (str(r.read(i, 4), 0, 4) !== "fLaC") return { ok: false, reason: "Not a FLAC file." };
  i += 4;
  const kept: Buffer[] = [];
  let vendor: string | null = null;
  let oldPictures: Buffer[] = [];
  let last = false;
  while (!last && i + 4 <= r.size) {
    const h = r.read(i, 4);
    last = !!(h[0] & 0x80);
    const type = h[0] & 0x7f;
    const len = h.readUIntBE(1, 3);
    const body = r.read(i + 4, len);
    if (type === 4) {
      try {
        vendor = parseVorbisComments(body).vendor;
      } catch {
        /* unreadable vendor */
      }
    } else if (type === 6) oldPictures.push(body);
    else if (type !== 1 && type !== 127) kept.push(flacBlock(type, body, false));
    i += 4 + len;
  }
  // The old picture goes only when there is a new one to replace it.
  if (pic) oldPictures = [];
  const blocks = [...kept, flacBlock(4, vorbisComment(f, vendor || o.vendor), false)];
  for (const p of oldPictures) blocks.push(flacBlock(6, p, false));
  if (pic) blocks.push(flacBlock(6, flacPictureBlock(pic), false));
  blocks.push(flacBlock(1, Buffer.alloc(FLAC_PADDING), true));
  const head = Buffer.concat([Buffer.from("fLaC", "latin1"), ...blocks]);
  return { ok: true, format: "flac", parts: [head, { start: i, end: r.size }], length: head.length + (r.size - i) };
}

const TAGGABLE = new Set(["wav", "aiff", "aifc", "mp3", "flac", "audio/wav", "audio/x-wav", "audio/wave", "audio/aiff", "audio/x-aiff", "audio/mpeg", "audio/mp3", "audio/flac", "audio/x-flac"]);

/** Whether tags can be written into a format or MIME type (WAV, AIFF, MP3, FLAC). */
export function canTag(formatOrMime: string): boolean {
  return TAGGABLE.has(String(formatOrMime).toLowerCase());
}

/**
 * The plan for a tagged copy of `file`, or why there cannot be one. The format is read
 * from the file's bytes. `pic` replaces the embedded picture; null keeps the old one in
 * a FLAC and carries an old APIC frame in an ID3 tag.
 */
export function planTaggedCopy(file: string, fields: TagFields, pic: Picture | null = null, opts: PlanOptions = {}): TagPlan {
  const r = openReader(file);
  try {
    const head = r.read(0, 16);
    let fmt = sniffFormat(head).ext;
    if (str(head, 0, 3) === "ID3" && str(r.read(id3v2Length(head), 4), 0, 4) === "fLaC") fmt = "flac";
    if (fmt === "wav") return planWav(r, fields, pic, opts);
    if (fmt === "aiff" || fmt === "aifc") return planAiff(r, fields, pic, opts);
    if (fmt === "flac") return planFlac(r, fields, pic, opts);
    if (fmt === "mp3") return planMp3(r, fields, pic, opts);
    const what = fmt || path.extname(file).slice(1) || "this file";
    return { ok: false, reason: `Tags can be written into WAV, AIFF, MP3 and FLAC, not ${fmt ? fmt.toUpperCase() : what}.` };
  } finally {
    r.close();
  }
}

/**
 * Send a plan down a writable: buffers as they are, ranges streamed off the original.
 * Resolves when the last byte has been handed to `out`; the caller ends it.
 */
export function streamPlan(plan: TagPlan, src: string, out: Writable): Promise<void> {
  if (!plan.ok) return Promise.reject(new Error(plan.reason));
  return new Promise((resolve, reject) => {
    const parts = [...plan.parts];
    let current: fs.ReadStream | null = null;
    let failed = false;
    const fail = (e: Error) => {
      if (failed) return;
      failed = true;
      if (current) current.destroy();
      reject(e);
    };
    out.on("error", fail);
    out.on("close", () => {
      if (current) current.destroy();
    });
    const next = (): void => {
      if (failed) return;
      const part = parts.shift();
      if (part === undefined) return resolve();
      if (Buffer.isBuffer(part)) {
        if (out.write(part)) setImmediate(next);
        else out.once("drain", next);
        return;
      }
      if (part.end <= part.start) return next();
      current = fs.createReadStream(src, { start: part.start, end: part.end - 1 });
      current.on("error", fail);
      current.on("end", () => {
        current = null;
        next();
      });
      current.pipe(out, { end: false });
    };
    next();
  });
}

const tmpName = (dest: string) => path.join(path.dirname(dest), `.${path.basename(dest)}.${randomBytes(4).toString("hex")}.part`);

/**
 * Write a plan to `dest`: into a temporary file beside it, flushed to disk, then renamed
 * over `dest`. A failure removes the temporary file and leaves `dest` as it was. The
 * written size is checked against the plan's length before the rename.
 */
export async function writePlan(plan: TagPlan, src: string, dest: string): Promise<string> {
  if (!plan.ok) throw new Error(plan.reason);
  const tmp = tmpName(dest);
  const out = fs.createWriteStream(tmp, { flags: "wx" });
  try {
    await new Promise<void>((resolve, reject) => {
      out.once("open", () => resolve());
      out.once("error", reject);
    });
    await streamPlan(plan, src, out);
    await new Promise<void>((resolve, reject) => out.end((e?: Error | null) => (e ? reject(e) : resolve())));
    const fh = await fs.promises.open(tmp, "r+");
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
    const size = (await fs.promises.stat(tmp)).size;
    if (size !== plan.length) throw new Error(`The tagged copy came out ${size} bytes, not the planned ${plan.length}.`);
    await fs.promises.rename(tmp, dest);
  } catch (e) {
    out.destroy();
    await fs.promises.rm(tmp, { force: true });
    throw e;
  }
  return dest;
}

/** Plan and write a tagged copy of `src` at `dest` (which must not be `src`; see writeTags). */
export async function writeTaggedCopy(src: string, dest: string, fields: TagFields, pic: Picture | null = null, opts: PlanOptions = {}): Promise<string> {
  if (path.resolve(src).toLowerCase() === path.resolve(dest).toLowerCase()) throw new Error("A tagged copy cannot be written over its original; use writeTags to tag in place.");
  return writePlan(planTaggedCopy(src, fields, pic, opts), src, dest);
}

/**
 * Tag a file in place, safely: the tagged copy is written beside it and renamed over
 * it, so the file is either the old one or the new one, never half of each.
 */
export async function writeTags(file: string, fields: TagFields, pic: Picture | null = null, opts: PlanOptions = {}): Promise<void> {
  const plan = planTaggedCopy(file, fields, pic, opts);
  await writePlan(plan, file, file);
}
