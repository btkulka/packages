// ID3: v2.2, 2.3 and 2.4 read (frames as they lie, then decoded into entries), v1 and
// v1.1 read, APEv2 read; ID3v2.3 and ID3v1 written.

import { clean, formatBytes, isTag4, looseText, str, titleCase, utf16be, type SeekReader } from "./bytes.js";
import { imageSize } from "./probe.js";
import { GENRES, ID3_LABELS, PIC_TYPES, V22, VC_LABELS, genreName } from "./vocab.js";
import type { Picture, TagEntry, TagFields, TagPicture } from "./types.js";

/** Padding left after the frames so a DJ program can edit the copy in place. */
export const ID3_PADDING = 2048;

export function syncsafe(b: Buffer, o: number): number {
  return ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
}
function writeSyncsafe(b: Buffer, o: number, n: number): void {
  b[o] = (n >> 21) & 0x7f;
  b[o + 1] = (n >> 14) & 0x7f;
  b[o + 2] = (n >> 7) & 0x7f;
  b[o + 3] = n & 0x7f;
}

/** Undo unsynchronisation: the zero inserted after every 0xFF. */
function unsync(b: Buffer): Buffer {
  const out = Buffer.alloc(b.length);
  let j = 0;
  for (let i = 0; i < b.length; i++) {
    out[j++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

/** The whole tag's length on disk, header and footer included, or 0 if there is none. */
export function id3v2Length(head: Buffer): number {
  if (head.length < 10 || str(head, 0, 3) !== "ID3" || head[3] > 4) return 0;
  return 10 + syncsafe(head, 6) + (head[5] & 0x10 ? 10 : 0);
}

/** ID3's four text encodings: 0 Latin-1, 1 UTF-16 with BOM, 2 UTF-16BE, 3 UTF-8. */
export function id3Text(buf: Buffer, enc: number): string {
  if (enc === 0) return buf.toString("latin1");
  if (enc === 3) return buf.toString("utf8");
  if (enc === 1) {
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return utf16be(buf.subarray(2));
    return buf.toString("utf16le");
  }
  return utf16be(buf);
}

/** Split at the first terminator for the encoding: one NUL, or two (aligned) for UTF-16. */
function splitTerminated(buf: Buffer, enc: number): [Buffer, Buffer] {
  const wide = enc === 1 || enc === 2;
  let i = 0;
  if (wide) {
    while (i + 1 < buf.length && !(buf[i] === 0 && buf[i + 1] === 0)) i += 2;
    return [buf.subarray(0, i), buf.subarray(Math.min(buf.length, i + 2))];
  }
  while (i < buf.length && buf[i] !== 0) i++;
  return [buf.subarray(0, i), buf.subarray(Math.min(buf.length, i + 1))];
}

export interface RawFrame {
  /** The 2.3/2.4 id (a 2.2 id is mapped when it has one). */
  id: string;
  rawId: string;
  data: Buffer;
  major: number;
}

/** The frames of a tag as they lie, undecoded: what a writer carries over. */
export function rawFrames(buf: Buffer): { major: number | null; frames: RawFrame[] } {
  if (buf.length < 10 || str(buf, 0, 3) !== "ID3") return { major: null, frames: [] };
  const major = buf[3];
  const flags = buf[5];
  let body = buf.subarray(10, 10 + syncsafe(buf, 6));
  if (flags & 0x80 && major < 4) body = unsync(body);
  let i = 0;
  if (flags & 0x40 && body.length >= 4) i += major === 4 ? syncsafe(body, 0) : body.readUInt32BE(0) + 4;
  const idLen = major === 2 ? 3 : 4;
  const hdr = major === 2 ? 6 : 10;
  const frames: RawFrame[] = [];
  while (i + hdr <= body.length) {
    const rawId = str(body, i, i + idLen);
    if (!isTag4(rawId)) break; // padding
    let size: number;
    if (major === 2) size = body.readUIntBE(i + 3, 3);
    // 2.4 sizes are syncsafe, but some writers used plain integers; a high bit settles it.
    else if (major === 4) size = (body[i + 4] | body[i + 5] | body[i + 6] | body[i + 7]) & 0x80 ? body.readUInt32BE(i + 4) : syncsafe(body, i + 4);
    else size = body.readUInt32BE(i + 4);
    const fflags = major === 2 ? 0 : body.readUInt16BE(i + 8);
    let data = body.subarray(i + hdr, i + hdr + size);
    i += hdr + size;
    if (!size) continue;
    const id = major === 2 ? V22[rawId] || rawId : rawId;
    if (major === 3 && fflags & 0x00c0) continue; // compressed or encrypted
    if (major === 4) {
      if (fflags & 0x0c) continue;
      if (fflags & 0x01) data = data.subarray(4); // data length indicator
      if (fflags & 0x02) data = unsync(data);
    }
    frames.push({ id, rawId, data, major });
  }
  return { major, frames };
}

type FramePicture = TagPicture & { data: Buffer };
type DecodedEntry = TagEntry & { picture?: FramePicture };

/** One frame as entries. Most are one; an involved-people list is one per role too. */
function decodeFrame(f: RawFrame): DecodedEntry[] {
  const { id, data, major } = f;
  const label = ID3_LABELS[id] || id;
  const P = "id3:";
  if (id === "TXXX" || id === "WXXX") {
    const enc = data[0];
    const [d, rest] = splitTerminated(data.subarray(1), enc);
    const desc = clean(id3Text(d, enc));
    const value = id === "WXXX" ? rest.toString("latin1") : id3Text(rest, enc);
    return [{ key: `${P}${id}:${desc}`, label: desc || label, value: clean(value) }];
  }
  if (id === "COMM" || id === "USLT") {
    const enc = data[0];
    const [d, rest] = splitTerminated(data.subarray(4), enc);
    const desc = clean(id3Text(d, enc));
    return [{ key: desc ? `${P}${id}:${desc}` : `${P}${id}`, label: desc ? `${label} (${desc})` : label, value: clean(id3Text(rest, enc)) }];
  }
  if (id === "APIC") {
    const enc = data[0];
    let mime: string;
    let rest: Buffer;
    if (major === 2) {
      const fmt = str(data, 1, 4).toUpperCase();
      mime = fmt === "JPG" ? "image/jpeg" : fmt === "PNG" ? "image/png" : `image/${fmt.toLowerCase()}`;
      rest = data.subarray(4);
    } else {
      const [m, r] = splitTerminated(data.subarray(1), 0);
      mime = m.toString("latin1");
      rest = r;
    }
    const type = rest[0];
    const [, img] = splitTerminated(rest.subarray(1), enc);
    const dims = imageSize(img);
    const picture: FramePicture = { mime, bytes: img.length, width: dims?.width ?? null, height: dims?.height ?? null, type, data: Buffer.from(img) };
    const shape = dims ? ` · ${dims.width} × ${dims.height}` : "";
    return [{ key: `${P}APIC`, label: "Picture", value: `${PIC_TYPES[type] || "Picture"} · ${mime} · ${formatBytes(img.length)}${shape}`, picture }];
  }
  if (id === "IPLS" || id === "TIPL" || id === "TMCL") {
    const enc = data[0];
    const out: DecodedEntry[] = [];
    const pairs: string[] = [];
    let rest = data.subarray(1);
    while (rest.length) {
      const [a, r1] = splitTerminated(rest, enc);
      const [b, r2] = splitTerminated(r1, enc);
      const role = clean(id3Text(a, enc));
      const name = clean(id3Text(b, enc));
      if (!role && !name) break;
      pairs.push(`${role}: ${name}`);
      if (role) out.push({ key: `${P}${id}:${role.toLowerCase()}`, label: titleCase(role), value: name });
      rest = r2;
    }
    out.unshift({ key: `${P}${id}`, label, value: pairs.join("; ") });
    return out;
  }
  if (id[0] === "T") {
    const enc = data[0];
    let value = clean(id3Text(data.subarray(1), enc));
    if (id === "TCON") value = genreName(value);
    return [{ key: `${P}${id}`, label, value }];
  }
  if (id[0] === "W") return [{ key: `${P}${id}`, label, value: clean(data.toString("latin1")) }];
  if (id === "UFID" || id === "PRIV") {
    const [owner, rest] = splitTerminated(data, 0);
    const o = owner.toString("latin1");
    const printable = rest.length <= 64 && /^[\x20-\x7e]*$/.test(rest.toString("latin1"));
    return [{ key: `${P}${id}:${o}`, label: `${label} (${o})`, value: printable ? rest.toString("latin1") : formatBytes(rest.length) }];
  }
  if (id === "POPM") {
    const [email, rest] = splitTerminated(data, 0);
    const who = email.toString("latin1");
    const count = rest.length > 1 ? rest.readUIntBE(1, Math.min(4, rest.length - 1)) : 0;
    return [{ key: `${P}POPM`, label, value: `${rest[0] || 0}/255${count ? ` · ${count} plays` : ""}${who ? ` (${who})` : ""}` }];
  }
  if (id === "PCNT") return [{ key: `${P}PCNT`, label, value: String(data.readUIntBE(0, Math.min(4, data.length))) }];
  if (id === "GEOB") {
    const enc = data[0];
    const [mime, r1] = splitTerminated(data.subarray(1), 0);
    const [fname, r2] = splitTerminated(r1, enc);
    const [desc, r3] = splitTerminated(r2, enc);
    const d = clean(id3Text(desc, enc));
    return [{ key: `${P}GEOB:${d}`, label: `Object (${d})`, value: [clean(id3Text(fname, enc)), mime.toString("latin1"), formatBytes(r3.length)].filter(Boolean).join(" · ") }];
  }
  return [{ key: `${P}${id}`, label, value: formatBytes(data.length) }];
}

export interface Id3v2Read {
  version: string;
  entries: TagEntry[];
  picture: FramePicture | null;
  frames: RawFrame[];
}

/** A whole ID3v2 tag (header included) as entries, the first picture, and the raw frames. */
export function parseId3v2(buf: Buffer): Id3v2Read | null {
  const { major, frames } = rawFrames(buf);
  if (major == null) return null;
  const entries: TagEntry[] = [];
  let picture: FramePicture | null = null;
  for (const f of frames) {
    let decoded: DecodedEntry[];
    try {
      decoded = decodeFrame(f);
    } catch {
      continue; // one malformed frame is not a malformed tag
    }
    for (const e of decoded) {
      if (e.picture) {
        picture = picture || e.picture;
        delete e.picture;
      }
      if (e.value !== "") entries.push(e);
    }
  }
  return { version: `id3v2.${major}`, entries, picture, frames };
}

/** The 128-byte ID3v1/v1.1 tail. */
export function parseId3v1(buf: Buffer): { version: string; entries: TagEntry[] } | null {
  if (buf.length < 128 || str(buf, 0, 3) !== "TAG") return null;
  const f = (s: number, e: number) => clean(looseText(buf.subarray(s, e)));
  const entries: TagEntry[] = [];
  const add = (k: string, label: string, v: string) => {
    if (v) entries.push({ key: `id3v1:${k}`, label, value: v });
  };
  add("title", "Title", f(3, 33));
  add("artist", "Artist", f(33, 63));
  add("album", "Album", f(63, 93));
  add("year", "Year", f(93, 97));
  const v11 = buf[125] === 0 && buf[126] !== 0;
  add("comment", "Comment", f(97, v11 ? 125 : 127));
  if (v11) add("track", "Track", String(buf[126]));
  if (buf[127] !== 255 && GENRES[buf[127]]) add("genre", "Genre", GENRES[buf[127]]);
  return { version: v11 ? "id3v1.1" : "id3v1", entries };
}

/** APEv2 at the tail of a file (before an ID3v1 tail, or last). */
export function parseApe(r: SeekReader): TagEntry[] | null {
  const probeAt = (pos: number): TagEntry[] | null => {
    if (pos < 0) return null;
    const foot = r.read(pos, 32);
    if (foot.length < 32 || str(foot, 0, 8) !== "APETAGEX") return null;
    const size = foot.readUInt32LE(12);
    const count = foot.readUInt32LE(16);
    if (size < 32) return null;
    const body = r.read(pos + 32 - size, size - 32);
    const entries: TagEntry[] = [];
    let i = 0;
    for (let k = 0; k < count && i + 8 <= body.length; k++) {
      const len = body.readUInt32LE(i);
      const flags = body.readUInt32LE(i + 4);
      let j = i + 8;
      while (j < body.length && body[j] !== 0) j++;
      const key = str(body, i + 8, j, "utf8");
      const value = body.subarray(j + 1, j + 1 + len);
      i = j + 1 + len;
      const text = (flags & 6) === 0;
      entries.push({ key: `ape:${key.toUpperCase()}`, label: VC_LABELS[key.toUpperCase()] || key, value: text ? clean(value.toString("utf8")) : formatBytes(value.length) });
    }
    return entries;
  };
  return probeAt(r.size - 32) || probeAt(r.size - 128 - 32);
}

// ---- writing ----------------------------------------------------------------------------

const latin1Safe = (s: unknown) => [...String(s)].every((c) => c.charCodeAt(0) < 256);
const encFor = (...strings: unknown[]) => (strings.every(latin1Safe) ? 0 : 1);
const id3Str = (s: unknown, enc: number) =>
  enc === 1 ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(String(s), "utf16le")]) : Buffer.from(String(s), "latin1");
const id3Term = (enc: number) => (enc === 1 ? Buffer.from([0, 0]) : Buffer.from([0]));
/** ID3v1 is Latin-1 only: the nearest thing rather than a stray byte. */
const toLatin1 = (s: unknown) =>
  String(s).replace(/[–—]/g, "-").replace(/℗/g, "(P)").replace(/©/g, "(C)").replace(/[^\x00-\xff]/g, "?");
export const blank = (v: unknown): boolean => v == null || v === false || String(v).trim() === "";

function frame(id: string, body: Buffer): Buffer {
  const h = Buffer.alloc(10);
  h.write(id, 0, 4, "latin1");
  h.writeUInt32BE(body.length, 4);
  return Buffer.concat([h, body]);
}
const textFrame = (id: string, text: unknown) => {
  const s = String(text).trim();
  const enc = encFor(s);
  return frame(id, Buffer.concat([Buffer.from([enc]), id3Str(s, enc)]));
};
const txxxFrame = (desc: string, text: string) => {
  const enc = encFor(desc, text);
  return frame("TXXX", Buffer.concat([Buffer.from([enc]), id3Str(desc, enc), id3Term(enc), id3Str(text, enc)]));
};
const commFrame = (text: string, desc = "") => {
  const enc = encFor(text, desc);
  return frame("COMM", Buffer.concat([Buffer.from([enc]), Buffer.from("eng", "latin1"), id3Str(desc, enc), id3Term(enc), id3Str(text, enc)]));
};
const urlFrame = (id: string, url: string) => frame(id, Buffer.from(latin1Safe(url) ? url : encodeURI(url), "latin1"));
const iplsFrame = (pairs: [string, string][]) => {
  const enc = encFor(...pairs.flat());
  const parts: Buffer[] = [Buffer.from([enc])];
  for (const [role, name] of pairs) parts.push(id3Str(role, enc), id3Term(enc), id3Str(name, enc), id3Term(enc));
  return frame("IPLS", Buffer.concat(parts));
};
const apicFrame = (pic: Picture) => frame("APIC", Buffer.concat([Buffer.from([0]), Buffer.from(pic.mime, "latin1"), Buffer.from([0, 3, 0]), pic.data]));

/**
 * The ID3v2.3 tag for a set of fields. `carry` is the file's existing tag: the frames
 * this does not itself write (a Serato beatgrid, a replay-gain scan, a private frame)
 * are kept, from a 2.3 tag whole and from a 2.4 tag the binary frames only.
 * Blank fields write nothing; see `clearBlank` for removing what was there.
 */
export function buildId3v2(f: TagFields, pic: Picture | null = null, carry: Buffer | null = null, opts: { clearBlank?: boolean } = {}): Buffer {
  const frames: Buffer[] = [];
  const written = new Set<string>();
  const T = (id: string, v: unknown) => {
    if (!blank(v)) {
      frames.push(textFrame(id, v));
      written.add(id);
    }
  };
  T("TIT2", f.title);
  T("TPE1", f.artist);
  T("TPE2", f.album_artist);
  T("TALB", f.album);
  if (f.track_number) T("TRCK", f.track_total ? `${f.track_number}/${f.track_total}` : String(f.track_number));
  if (f.disc !== undefined) T("TPOS", f.disc);
  else T("TPOS", "1/1");
  T("TCON", f.genre);
  T("TBPM", f.bpm);
  T("TKEY", f.key);
  T("TSRC", f.isrc);
  T("TCOM", f.writers);
  T("TPUB", f.publisher);
  T("TPE4", f.remixer);
  T("TOPE", f.original_artist);
  if (f.date && /^\d{4}-\d{2}-\d{2}$/.test(f.date)) {
    T("TYER", f.date.slice(0, 4));
    T("TDAT", f.date.slice(8, 10) + f.date.slice(5, 7));
  } else T("TYER", f.year);
  T("TIT3", f.version);
  T("TLEN", f.length_ms);
  T("TCOP", f.copyright);
  if (!blank(f.comment)) {
    frames.push(commFrame(String(f.comment).trim()));
    written.add("COMM");
  }
  if (!blank(f.producers)) {
    frames.push(iplsFrame([["producer", String(f.producers).trim()]]));
    written.add("IPLS");
  }
  const X = (desc: string, v: unknown) => {
    if (!blank(v)) {
      frames.push(txxxFrame(desc, String(v).trim()));
      written.add(`TXXX:${desc}`);
    }
  };
  X("INITIALKEY", f.key);
  X("PRODUCER", f.producers);
  X("LABEL", f.publisher);
  if (f.explicit) X("ITUNESADVISORY", "1");
  if (!blank(f.url)) {
    frames.push(urlFrame("WOAF", String(f.url).trim()));
    written.add("WOAF");
  }
  if (!blank(f.artist_url)) {
    frames.push(urlFrame("WOAR", String(f.artist_url).trim()));
    written.add("WOAR");
  }
  if (pic) {
    frames.push(apicFrame(pic));
    written.add("APIC");
  }
  // With clearBlank, a field present but blank (null or "") also drops the carried frames
  // it would have written, so clearing a key really clears it. Without it (the default),
  // a blank field writes nothing and an old frame of that kind is carried over.
  const cleared = new Set<string>();
  const CLEARS: [keyof TagFields, string[]][] = [
    ["title", ["TIT2"]], ["artist", ["TPE1"]], ["album_artist", ["TPE2"]], ["album", ["TALB"]], ["genre", ["TCON"]],
    ["bpm", ["TBPM", "TXXX:BPM"]], ["key", ["TKEY", "TXXX:INITIALKEY", "TXXX:INITIAL KEY", "TXXX:KEY"]], ["isrc", ["TSRC"]],
    ["writers", ["TCOM"]], ["publisher", ["TPUB", "TXXX:LABEL"]], ["remixer", ["TPE4", "TXXX:REMIXER"]], ["original_artist", ["TOPE"]],
    ["version", ["TIT3"]], ["copyright", ["TCOP"]], ["comment", ["COMM"]], ["producers", ["IPLS", "TXXX:PRODUCER"]],
    ["url", ["WOAF"]], ["artist_url", ["WOAR"]],
  ];
  if (opts.clearBlank) for (const [field, ids] of CLEARS) if (field in f && blank(f[field])) for (const id of ids) cleared.add(id);
  if (carry) {
    for (const fr of rawFrames(carry).frames) {
      // A 2.3 frame travels as it is. From 2.4 only the binary frames can (its text may be
      // UTF-8, which 2.3 has no encoding byte for), and 2.2 frames not at all.
      const textual = fr.id[0] === "T" || fr.id[0] === "W" || ["COMM", "USLT", "IPLS", "TXXX"].includes(fr.id);
      if (fr.major === 2 || (fr.major === 4 && textual)) continue;
      if (fr.id === "TXXX") {
        const enc = fr.data[0];
        const desc = clean(id3Text(splitTerminated(fr.data.subarray(1), enc)[0], enc)).toUpperCase();
        if (written.has(`TXXX:${desc}`) || cleared.has(`TXXX:${desc}`)) continue;
      } else if (written.has(fr.id) || cleared.has(fr.id)) continue;
      if (!isTag4(fr.id) || fr.id.length !== 4) continue;
      frames.push(frame(fr.id, fr.data));
    }
  }
  const body = Buffer.concat(frames);
  const head = Buffer.alloc(10);
  head.write("ID3", 0, "latin1");
  head[3] = 3;
  writeSyncsafe(head, 6, body.length + ID3_PADDING);
  return Buffer.concat([head, body, Buffer.alloc(ID3_PADDING)]);
}

/** The 128-byte ID3v1.1 tail for a set of fields. */
export function buildId3v1(f: TagFields): Buffer {
  const b = Buffer.alloc(128);
  b.write("TAG", 0, "latin1");
  const put = (s: unknown, o: number, n: number) => {
    if (!blank(s)) b.write(toLatin1(s).slice(0, n), o, n, "latin1");
  };
  put(f.title, 3, 30);
  put(f.artist, 33, 30);
  put(f.album, 63, 30);
  put(f.year || String(f.date || "").slice(0, 4), 93, 4);
  put(f.comment, 97, 28);
  b[126] = Math.min(255, Number(f.track_number) || 0);
  const g = GENRES.indexOf(String(f.genre || ""));
  b[127] = g >= 0 ? g : 255;
  return b;
}
