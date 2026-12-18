// Reading: every tag container in a file reported as entries, and one flat set of fields
// distilled from them. Sync IO with seeks: a chunk walk reads a header, skips the audio
// and reads the next header, so reading a two-gigabyte WAV reads a few kilobytes.

import { bufferReader, clean, formatBytes, isTag4, looseText, openReader, str, titleCase, type SeekReader } from "./bytes.js";
import { id3v2Length, parseApe, parseId3v1, parseId3v2 } from "./id3.js";
import { imageSize } from "./probe.js";
import { AIFF_TEXT, GENRES, INFO_LABELS, MP4_LABELS, NOTES, PIC_TYPES, RIFF_NOTED, SOURCES, VC_LABELS, genreName } from "./vocab.js";
import type { ReadFields, ReadTagsResult, TagEntry, TagFormat, TagPicture } from "./types.js";

type FullPicture = TagPicture & { data: Buffer };
interface Gathered {
  format: TagFormat;
  containers: string[];
  entries: TagEntry[];
  picture: FullPicture | null;
}

// ---- RIFF and AIFF chunks ----------------------------------------------------------------

/** The sub-chunks of a LIST INFO (the body after "INFO"). */
export function parseInfo(buf: Buffer): TagEntry[] {
  const entries: TagEntry[] = [];
  let i = 0;
  while (i + 8 <= buf.length) {
    const id = str(buf, i, i + 4);
    const size = buf.readUInt32LE(i + 4);
    const v = clean(looseText(buf.subarray(i + 8, i + 8 + size)));
    if (v && isTag4(id)) entries.push({ key: `info:${id}`, label: INFO_LABELS[id] || id, value: v });
    i += 8 + size + (size % 2);
  }
  return entries;
}

/** Broadcast Wave: who made the file, when, and (version 2) how loud it is. */
export function parseBext(b: Buffer): TagEntry[] {
  const entries: TagEntry[] = [];
  const add = (k: string, label: string, v: unknown) => {
    if (v !== "" && v != null) entries.push({ key: `bext:${k}`, label, value: String(v) });
  };
  const text = (s: number, e: number) => clean(looseText(b.subarray(s, e)));
  add("description", "Description", text(0, 256));
  add("originator", "Originator", text(256, 288));
  add("originator_reference", "Originator reference", text(288, 320));
  add("origination_date", "Origination date", text(320, 330));
  add("origination_time", "Origination time", text(330, 338));
  if (b.length >= 346) {
    const ref = Number(b.readBigUInt64LE(338));
    if (ref) add("time_reference", "Time reference (samples)", ref);
  }
  const version = b.length >= 348 ? b.readUInt16LE(346) : 0;
  if (version >= 2 && b.length >= 422) {
    const loud = (k: string, label: string, o: number) => {
      const v = b.readInt16LE(o) / 100;
      if (v) add(k, label, v.toFixed(2));
    };
    loud("loudness_integrated", "Integrated loudness (LUFS)", 412);
    loud("loudness_range", "Loudness range (LU)", 414);
    loud("max_true_peak", "Max true peak (dBTP)", 416);
    loud("max_momentary", "Max momentary loudness (LUFS)", 418);
    loud("max_short_term", "Max short-term loudness (LUFS)", 420);
  }
  if (b.length > 602) add("coding_history", "Coding history", text(602, b.length));
  return entries;
}

/** ACIDized WAV: the tempo, meter and root a loop was cut at. */
export function parseAcid(b: Buffer): TagEntry[] {
  if (b.length < 24) return [];
  const flags = b.readUInt32LE(0);
  const entries: TagEntry[] = [];
  const tempo = b.readFloatLE(20);
  if (tempo > 0 && Number.isFinite(tempo)) entries.push({ key: "acid:tempo", label: "Tempo (ACID)", value: String(Math.round(tempo * 100) / 100) });
  const beats = b.readUInt32LE(12);
  if (beats) entries.push({ key: "acid:beats", label: "Beats (ACID)", value: String(beats) });
  const den = b.readUInt16LE(16);
  const num = b.readUInt16LE(18);
  if (num && den) entries.push({ key: "acid:meter", label: "Meter (ACID)", value: `${num}/${den}` });
  if (flags & 0x02) {
    const root = b.readUInt16LE(4);
    entries.push({ key: "acid:root", label: "Root note (ACID)", value: `${NOTES[root % 12]}${Math.floor(root / 12) - 1}` });
  }
  entries.push({ key: "acid:kind", label: "ACID kind", value: flags & 0x01 ? "one-shot" : "loop" });
  return entries;
}

function addId3(out: Gathered, buf: Buffer): void {
  const t = parseId3v2(buf);
  if (!t) return;
  out.containers.push(t.version);
  out.entries.push(...t.entries);
  out.picture = out.picture || t.picture;
}

function readWav(r: SeekReader): Gathered | null {
  const h = r.read(0, 12);
  const sig = str(h, 0, 4);
  if ((sig !== "RIFF" && sig !== "RF64") || str(h, 8, 12) !== "WAVE") return null;
  const out: Gathered = { format: "wav", containers: [], entries: [], picture: null };
  let i = 12;
  while (i + 8 <= r.size) {
    const ch = r.read(i, 8);
    const id = str(ch, 0, 4);
    const size = ch.readUInt32LE(4);
    if (id === "LIST" && str(r.read(i + 8, 4), 0, 4) === "INFO") {
      out.containers.push("riff-info");
      out.entries.push(...parseInfo(r.read(i + 12, size - 4)));
    } else if (id === "id3 " || id === "ID3 ") {
      addId3(out, r.read(i + 8, size));
    } else if (id === "bext") {
      out.containers.push("bext");
      out.entries.push(...parseBext(r.read(i + 8, size)));
    } else if (id === "acid") {
      out.containers.push("acid");
      out.entries.push(...parseAcid(r.read(i + 8, size)));
    } else if (RIFF_NOTED[id]) {
      out.entries.push({ key: `riff:${id.trim()}`, label: RIFF_NOTED[id], value: `present · ${formatBytes(size)}` });
    }
    // RF64's data size is 0xFFFFFFFF: it is the last thing worth walking to.
    if (sig === "RF64" && id === "data" && size === 0xffffffff) break;
    i += 8 + size + (size % 2);
  }
  return out;
}

function readAiff(r: SeekReader): Gathered | null {
  const h = r.read(0, 12);
  if (str(h, 0, 4) !== "FORM") return null;
  const form = str(h, 8, 12);
  if (form !== "AIFF" && form !== "AIFC") return null;
  const out: Gathered = { format: form === "AIFC" ? "aifc" : "aiff", containers: [], entries: [], picture: null };
  let i = 12;
  while (i + 8 <= r.size) {
    const ch = r.read(i, 8);
    const id = str(ch, 0, 4);
    const size = ch.readUInt32BE(4);
    if (AIFF_TEXT[id]) {
      const v = clean(looseText(r.read(i + 8, size)));
      if (v) {
        if (!out.containers.includes("aiff-text")) out.containers.push("aiff-text");
        out.entries.push({ key: `aiff:${id}`, label: AIFF_TEXT[id], value: v });
      }
    } else if (id === "COMT") {
      const b = r.read(i + 8, size);
      const n = b.length >= 2 ? b.readUInt16BE(0) : 0;
      let j = 2;
      for (let k = 0; k < n && j + 8 <= b.length; k++) {
        const len = b.readUInt16BE(j + 6);
        const v = clean(looseText(b.subarray(j + 8, j + 8 + len)));
        if (v) out.entries.push({ key: `aiff:COMT:${k + 1}`, label: n > 1 ? `Comment ${k + 1}` : "Comment", value: v });
        j += 8 + len + (len % 2);
      }
    } else if (id === "ID3 " || id === "id3 ") {
      addId3(out, r.read(i + 8, size));
    }
    i += 8 + size + (size % 2);
  }
  return out;
}

// ---- Vorbis comments, FLAC, Ogg -------------------------------------------------------------

export function parseFlacPicture(b: Buffer): FullPicture {
  const type = b.readUInt32BE(0);
  const ml = b.readUInt32BE(4);
  const mime = b.toString("latin1", 8, 8 + ml);
  let i = 8 + ml;
  const dl = b.readUInt32BE(i);
  i += 4 + dl;
  const width = b.readUInt32BE(i);
  const height = b.readUInt32BE(i + 4);
  i += 16;
  const len = b.readUInt32BE(i);
  const data = Buffer.from(b.subarray(i + 4, i + 4 + len));
  return { mime, bytes: data.length, width: width || null, height: height || null, type, data };
}

export function parseVorbisComments(b: Buffer): { vendor: string; entries: TagEntry[]; pictures: FullPicture[] } {
  const vlen = b.readUInt32LE(0);
  const vendor = clean(b.toString("utf8", 4, 4 + vlen));
  let i = 4 + vlen;
  const n = b.readUInt32LE(i);
  i += 4;
  const entries: TagEntry[] = [];
  const pictures: FullPicture[] = [];
  if (vendor) entries.push({ key: "vc:VENDOR", label: "Vendor", value: vendor });
  for (let k = 0; k < n && i + 4 <= b.length; k++) {
    const len = b.readUInt32LE(i);
    const s = b.toString("utf8", i + 4, i + 4 + len);
    i += 4 + len;
    const eq = s.indexOf("=");
    if (eq < 0) continue;
    const key = s.slice(0, eq).toUpperCase();
    const value = s.slice(eq + 1);
    if (key === "METADATA_BLOCK_PICTURE") {
      try {
        pictures.push(parseFlacPicture(Buffer.from(value, "base64")));
      } catch {
        /* a bad picture is not a bad tag */
      }
      continue;
    }
    if (clean(value) !== "") entries.push({ key: `vc:${key}`, label: VC_LABELS[key] || titleCase(key), value: clean(value) });
  }
  return { vendor, entries, pictures };
}

function pictureEntry(p: TagPicture): TagEntry {
  const shape = p.width ? ` · ${p.width} × ${p.height}` : "";
  return { key: "vc:PICTURE", label: "Picture", value: `${PIC_TYPES[p.type] || "Picture"} · ${p.mime} · ${formatBytes(p.bytes)}${shape}` };
}

function readFlac(r: SeekReader): Gathered | null {
  let i = id3v2Length(r.read(0, 10));
  const lead = i ? parseId3v2(r.read(0, i)) : null;
  if (str(r.read(i, 4), 0, 4) !== "fLaC") return null;
  const out: Gathered = { format: "flac", containers: [], entries: [], picture: null };
  if (lead) {
    out.containers.push(lead.version);
    out.entries.push(...lead.entries);
    out.picture = lead.picture;
  }
  i += 4;
  let last = false;
  while (!last && i + 4 <= r.size) {
    const h = r.read(i, 4);
    last = !!(h[0] & 0x80);
    const type = h[0] & 0x7f;
    const len = h.readUIntBE(1, 3);
    if (type === 4) {
      const vc = parseVorbisComments(r.read(i + 4, len));
      out.containers.push("vorbis-comment");
      out.entries.push(...vc.entries);
      for (const p of vc.pictures) {
        out.entries.push(pictureEntry(p));
        out.picture = out.picture || p;
      }
    } else if (type === 6) {
      const p = parseFlacPicture(r.read(i + 4, len));
      out.entries.push(pictureEntry(p));
      out.picture = out.picture || p;
    }
    i += 4 + len;
  }
  return out;
}

/** The comment header of a Vorbis or Opus stream: its second packet, reassembled. */
function readOgg(r: SeekReader): Gathered | null {
  const buf = r.read(0, 1 << 18);
  if (str(buf, 0, 4) !== "OggS") return null;
  const packets: Buffer[] = [];
  let cur: Buffer[] = [];
  let serial: number | null = null;
  let i = 0;
  while (i + 27 <= buf.length && str(buf, i, i + 4) === "OggS" && packets.length < 2) {
    const s = buf.readUInt32LE(i + 14);
    const nseg = buf[i + 26];
    const lacing = buf.subarray(i + 27, i + 27 + nseg);
    let p = i + 27 + nseg;
    if (serial === null) serial = s;
    for (let k = 0; k < nseg; k++) {
      const l = lacing[k];
      if (s === serial) {
        cur.push(buf.subarray(p, p + l));
        if (l < 255) {
          packets.push(Buffer.concat(cur));
          cur = [];
        }
      }
      p += l;
    }
    i = p;
  }
  const out: Gathered = { format: "ogg", containers: [], entries: [], picture: null };
  const second = packets[1];
  if (!second) return out;
  let body: Buffer | null = null;
  if (str(second, 0, 7) === "\x03vorbis") {
    body = second.subarray(7);
    out.format = "ogg-vorbis";
  } else if (str(second, 0, 8) === "OpusTags") {
    body = second.subarray(8);
    out.format = "opus";
  }
  if (!body) return out;
  try {
    const vc = parseVorbisComments(body);
    out.containers.push("vorbis-comment");
    out.entries.push(...vc.entries);
    for (const p of vc.pictures) {
      out.entries.push(pictureEntry(p));
      out.picture = out.picture || p;
    }
  } catch {
    /* a page boundary fell inside the header: nothing rather than garbage */
  }
  return out;
}

// ---- MP4 ---------------------------------------------------------------------------------------

function readMp4(r: SeekReader): Gathered | null {
  if (str(r.read(4, 8), 0, 4) !== "ftyp") return null;
  const out: Gathered = { format: "mp4", containers: [], entries: [], picture: null };
  let i = 0;
  let moov: { start: number; end: number } | null = null;
  while (i + 8 <= r.size) {
    const h = r.read(i, 16);
    let size = h.readUInt32BE(0);
    let hdr = 8;
    if (size === 1 && h.length >= 16) {
      size = Number(h.readBigUInt64BE(8));
      hdr = 16;
    } else if (size === 0) size = r.size - i;
    if (size < hdr) break;
    if (str(h, 4, 8) === "moov") {
      moov = { start: i + hdr, end: i + size };
      break;
    }
    i += size;
  }
  if (!moov) return out;
  const buf = r.read(moov.start, moov.end - moov.start);
  const find = (s: number, e: number, want: string) => {
    let j = s;
    while (j + 8 <= e) {
      const sz = buf.readUInt32BE(j);
      if (sz < 8) return null;
      if (str(buf, j + 4, j + 8) === want) return { at: j + 8, end: Math.min(j + sz, e) };
      j += sz;
    }
    return null;
  };
  const udta = find(0, buf.length, "udta");
  const meta = udta && find(udta.at, udta.end, "meta");
  const ilst = meta && find(meta.at + 4, meta.end, "ilst"); // meta is a full box: version and flags first
  if (!ilst) return out;
  out.containers.push("ilst");
  let j = ilst.at;
  while (j + 8 <= ilst.end) {
    const sz = buf.readUInt32BE(j);
    if (sz < 8) break;
    const atom = str(buf, j + 4, j + 8, "latin1");
    const end = j + sz;
    let name = atom;
    let label = MP4_LABELS[atom] || atom;
    if (atom === "----") {
      const mean = find(j + 8, end, "mean");
      const nm = find(j + 8, end, "name");
      const meanS = mean ? str(buf, mean.at + 4, mean.end, "utf8") : "";
      const nameS = nm ? str(buf, nm.at + 4, nm.end, "utf8") : "";
      name = `----:${meanS}:${nameS}`;
      label = nameS || label;
    }
    let k = j + 8;
    while (k + 16 <= end) {
      const dsz = buf.readUInt32BE(k);
      if (dsz < 16) break;
      if (str(buf, k + 4, k + 8) === "data") {
        const kind = buf.readUInt32BE(k + 8) & 0xffffff;
        const e = decodeMp4Data(atom, name, label, kind, buf.subarray(k + 16, k + dsz));
        if (e && "picture" in e) {
          const p = e.picture;
          out.picture = out.picture || p;
          out.entries.push({ key: "mp4:covr", label: "Cover", value: `${p.mime} · ${formatBytes(p.bytes)}${p.width ? ` · ${p.width} × ${p.height}` : ""}` });
        } else if (e) out.entries.push(e);
      }
      k += dsz;
    }
    j = end;
  }
  return out;
}

function decodeMp4Data(atom: string, name: string, label: string, kind: number, p: Buffer): TagEntry | { picture: FullPicture } | null {
  const key = `mp4:${name}`;
  if (kind === 13 || kind === 14 || atom === "covr") {
    const mime = kind === 14 ? "image/png" : p[0] === 0x89 && p[1] === 0x50 ? "image/png" : "image/jpeg";
    const dims = imageSize(p);
    return { picture: { mime, bytes: p.length, width: dims?.width ?? null, height: dims?.height ?? null, type: 3, data: Buffer.from(p) } };
  }
  if (kind === 1) return { key, label, value: clean(p.toString("utf8")) };
  if (kind === 21 || kind === 22) {
    const n = !p.length
      ? 0
      : p.length === 8
        ? Number(kind === 21 ? p.readBigInt64BE(0) : p.readBigUInt64BE(0))
        : kind === 21
          ? p.readIntBE(0, Math.min(p.length, 6))
          : p.readUIntBE(0, Math.min(p.length, 6));
    if (atom === "rtng") return { key, label, value: n === 1 || n === 4 ? "explicit" : n === 2 ? "clean" : String(n) };
    return { key, label, value: String(n) };
  }
  if (kind === 0) {
    if ((atom === "trkn" || atom === "disk") && p.length >= 6) {
      const n = p.readUInt16BE(2);
      const t = p.readUInt16BE(4);
      return { key, label, value: t ? `${n}/${t}` : String(n) };
    }
    if (atom === "gnre" && p.length >= 2) {
      const g = GENRES[p.readUInt16BE(0) - 1];
      return g ? { key, label, value: g } : null;
    }
    // tmpo written with the implicit type by some taggers.
    if (atom === "tmpo" && p.length === 2) return { key, label, value: String(p.readUInt16BE(0)) };
  }
  return { key, label, value: formatBytes(p.length) };
}

// ---- MP3 ----------------------------------------------------------------------------------------

function readMp3(r: SeekReader): Gathered {
  const out: Gathered = { format: "mp3", containers: [], entries: [], picture: null };
  const len = id3v2Length(r.read(0, 10));
  if (len) addId3(out, r.read(0, len));
  const ape = parseApe(r);
  if (ape) {
    out.containers.push("apev2");
    out.entries.push(...ape);
  }
  const v1 = r.size >= 128 ? parseId3v1(r.read(r.size - 128, 128)) : null;
  if (v1) {
    out.containers.push(v1.version);
    out.entries.push(...v1.entries);
  }
  return out;
}

// ---- the flat fields ------------------------------------------------------------------------------

/** Distil the flat fields from entries, by SOURCES order. Keys match case-insensitively. */
export function fieldsFrom(entries: TagEntry[]): ReadFields {
  const map = new Map<string, string>();
  for (const e of entries) {
    const k = e.key.toLowerCase();
    if (!map.has(k) && e.value !== "") map.set(k, e.value);
  }
  const pick = (sources: readonly string[]): string => {
    for (const s of sources) {
      const k = s.toLowerCase();
      if (k.endsWith(":*")) {
        const prefix = k.slice(0, -1);
        for (const [key, v] of map) if (key.startsWith(prefix) && !/^itun/i.test(key.slice(prefix.length))) return v;
      } else if (map.has(k)) return map.get(k)!;
    }
    return "";
  };
  const raw: Record<string, string> = {};
  for (const [name, sources] of Object.entries(SOURCES)) raw[name] = pick(sources);

  const bpm = parseFloat(String(raw.bpm).replace(",", "."));
  const trk = String(raw.track_number).match(/^(\d+)(?:\s*\/\s*(\d+))?/);
  const y = String(raw.date).match(/\d{4}/);
  const year = y ? y[0] : "";
  let date = raw.date;
  const dat = map.get("id3:tdat");
  if (year && date.length === 4 && dat && /^\d{4}$/.test(dat)) date = `${year}-${dat.slice(2, 4)}-${dat.slice(0, 2)}`;
  return {
    title: raw.title,
    version: raw.version,
    artist: raw.artist,
    album_artist: raw.album_artist,
    album: raw.album,
    remixer: raw.remixer,
    original_artist: raw.original_artist,
    genre: raw.genre ? genreName(raw.genre) : "",
    bpm: bpm > 0 && Number.isFinite(bpm) ? Math.round(bpm * 100) / 100 : null,
    key: raw.key,
    isrc: String(raw.isrc).replace(/[-\s]/g, "").toUpperCase(),
    writers: raw.writers,
    producers: raw.producers,
    publisher: raw.publisher,
    date,
    year,
    track_number: trk ? Number(trk[1]) : null,
    track_total: trk && trk[2] ? Number(trk[2]) : Number(raw.track_total) || null,
    comment: raw.comment,
    copyright: raw.copyright,
    url: raw.url,
    artist_url: raw.artist_url,
    explicit: /^(1|4|true|yes|explicit)$/i.test(String(raw.explicit).trim()),
    lyrics: raw.lyrics,
    encoder: raw.encoder,
  };
}

function gather(r: SeekReader): Gathered {
  const head = r.read(0, 12);
  const sig = str(head, 0, 4);
  let out: Gathered | null = null;
  if (sig === "RIFF" || sig === "RF64") out = readWav(r);
  else if (sig === "FORM") out = readAiff(r);
  else if (sig === "fLaC") out = readFlac(r);
  else if (str(head, 4, 8) === "ftyp") out = readMp4(r);
  else if (sig === "OggS") out = readOgg(r);
  else if (str(head, 0, 3) === "ID3") {
    // A FLAC with an ID3 tag in front is still a FLAC: look past the tag.
    const len = id3v2Length(r.read(0, 10));
    if (str(r.read(len, 4), 0, 4) === "fLaC") out = readFlac(r);
  }
  return out || readMp3(r);
}

function finish(out: Gathered): ReadTagsResult {
  const entries = out.entries.map((e) => ({ key: e.key, label: e.label, value: String(e.value).slice(0, 1000) }));
  const p = out.picture;
  return {
    format: out.format,
    containers: out.containers,
    entries,
    fields: fieldsFrom(entries),
    picture: p ? { mime: p.mime, bytes: p.bytes, width: p.width, height: p.height, type: p.type } : null,
  };
}

/**
 * Everything a file says about itself: format, tag containers, every entry, the flat
 * fields, and the first picture's description. The format comes from the bytes, not
 * the extension. Never throws for a file it does not understand (no entries, empty
 * fields); throws only if the file cannot be opened.
 */
export function readTags(file: string): ReadTagsResult {
  const r = openReader(file);
  try {
    return finish(safeGather(r));
  } finally {
    r.close();
  }
}

/** readTags over bytes already in memory (a download, a test fixture). */
export function readTagsFromBuffer(buf: Buffer): ReadTagsResult {
  return finish(safeGather(bufferReader(buf)));
}

function safeGather(r: SeekReader): Gathered {
  try {
    return gather(r);
  } catch {
    return { format: "mp3", containers: [], entries: [], picture: null };
  }
}

/** The first embedded picture with its bytes, or null: the cover art for a file. */
export function readPicture(file: string): (TagPicture & { data: Buffer }) | null {
  const r = openReader(file);
  try {
    return safeGather(r).picture;
  } finally {
    r.close();
  }
}
