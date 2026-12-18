// Every fixture is built byte by byte to a known answer (ported from nhi-dashboard's
// tests/tags.test.js, plus probes, sniffing, the AIFF repair and integrity check, and the
// walk). A reader that gets 128 back out of a TBPM it did not write cannot pass by accident.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire } from "node:module";
import * as tags from "./index.js";
import type { ReadTagsResult, TagFields } from "./index.js";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "audio-tags-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const src = (name: string) => path.join(TMP, name);
const write = (name: string, buf: Buffer) => {
  fs.mkdirSync(path.dirname(src(name)), { recursive: true });
  fs.writeFileSync(src(name), buf);
  return src(name);
};

// ---- builders ----------------------------------------------------------------------------

const u32be = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const u32le = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u16be = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const lat = (s: string) => Buffer.from(s, "latin1");
const pad = (b: Buffer) => (b.length % 2 ? Buffer.concat([b, Buffer.alloc(1)]) : b);

function frame3(id: string, body: Buffer) { return Buffer.concat([lat(id), u32be(body.length), Buffer.alloc(2), body]); }
function frame4(id: string, body: Buffer) { const s = Buffer.alloc(4); s[0] = (body.length >> 21) & 0x7f; s[1] = (body.length >> 14) & 0x7f; s[2] = (body.length >> 7) & 0x7f; s[3] = body.length & 0x7f; return Buffer.concat([lat(id), s, Buffer.alloc(2), body]); }
function frame2(id: string, body: Buffer) { const s = Buffer.alloc(3); s.writeUIntBE(body.length, 0, 3); return Buffer.concat([lat(id), s, body]); }
function text(s: string, enc = 0) {
  const b = enc === 1 ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, "utf16le")]) : enc === 3 ? Buffer.from(s, "utf8") : lat(s);
  return Buffer.concat([Buffer.from([enc]), b]);
}
function id3(frames: Buffer[], major = 3, flags = 0) {
  const body = Buffer.concat(frames);
  const h = Buffer.alloc(10);
  h.write("ID3", 0, "latin1"); h[3] = major; h[5] = flags;
  h[6] = (body.length >> 21) & 0x7f; h[7] = (body.length >> 14) & 0x7f; h[8] = (body.length >> 7) & 0x7f; h[9] = body.length & 0x7f;
  return Buffer.concat([h, body]);
}
function png(w = 4, h = 4) {
  const ihdr = Buffer.concat([u32be(13), lat("IHDR"), u32be(w), u32be(h), Buffer.from([8, 2, 0, 0, 0]), u32be(0)]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr]);
}
const apic = (img: Buffer, mime = "image/png") => frame3("APIC", Buffer.concat([Buffer.from([0]), lat(mime), Buffer.from([0, 3, 0]), img]));

const chunkLE = (id: string, body: Buffer) => Buffer.concat([lat(id), u32le(body.length), pad(body)]);
const chunkBE = (id: string, body: Buffer) => Buffer.concat([lat(id), u32be(body.length), pad(body)]);
function fmtChunk(rate = 44100, depth = 16, channels = 2) {
  const b = Buffer.alloc(16);
  b.writeUInt16LE(1, 0); b.writeUInt16LE(channels, 2); b.writeUInt32LE(rate, 4); b.writeUInt32LE((rate * channels * depth) / 8, 8); b.writeUInt16LE((channels * depth) / 8, 12); b.writeUInt16LE(depth, 14);
  return chunkLE("fmt ", b);
}
function wav(chunks: Buffer[]) {
  const body = Buffer.concat(chunks);
  return Buffer.concat([lat("RIFF"), u32le(body.length + 4), lat("WAVE"), body]);
}
function audioData(seconds = 2, rate = 44100, depth = 16, channels = 2) {
  const data = Buffer.alloc(Math.round(((rate * channels * depth) / 8) * seconds));
  for (let i = 0; i < data.length; i++) data[i] = (i * 7) & 0xff;
  return data;
}
const info = (pairs: [string, string][]) => chunkLE("LIST", Buffer.concat([lat("INFO"), ...pairs.map(([id, v]) => chunkLE(id, Buffer.from(v + "\0", "utf8")))]));

function aiff(chunks: Buffer[], form = "AIFF") {
  const body = Buffer.concat(chunks);
  return Buffer.concat([lat("FORM"), u32be(body.length + 4), lat(form), body]);
}
function commBody(frames: number, rate = 44100, depth = 16, channels = 2) {
  const b = Buffer.alloc(18);
  b.writeUInt16BE(channels, 0); b.writeUInt32BE(frames, 2); b.writeUInt16BE(depth, 6);
  b.writeUInt16BE(0x400e, 8); b.writeUInt32BE((rate << 16) >>> 0, 10);
  return b;
}
const commChunk = (frames: number, rate = 44100, depth = 16, channels = 2) => chunkBE("COMM", commBody(frames, rate, depth, channels));

function mp3Audio(seconds = 2, kbps = 128) {
  const bytes = Math.round((kbps * 1000 * seconds) / 8);
  const b = Buffer.alloc(bytes);
  for (let i = 0; i < bytes; i++) b[i] = (i * 13) & 0xff;
  b[0] = 0xff; b[1] = 0xfb; b[2] = 0x90; b[3] = 0x00;
  return b;
}
function id3v1(title: string, artist: string, track: number, genre: number) {
  const b = Buffer.alloc(128);
  b.write("TAG", 0, "latin1"); b.write(title, 3, 30, "latin1"); b.write(artist, 33, 30, "latin1"); b.write("2026", 93, 4, "latin1"); b.write("a comment", 97, 28, "latin1");
  b[125] = 0; b[126] = track; b[127] = genre;
  return b;
}

function vorbis(items: string[], vendor = "reference libFLAC 1.4.3") {
  const vb = Buffer.from(vendor, "utf8");
  return Buffer.concat([u32le(vb.length), vb, u32le(items.length), ...items.map((s) => { const b = Buffer.from(s, "utf8"); return Buffer.concat([u32le(b.length), b]); })]);
}
function flacBlock(type: number, body: Buffer, last = false) { const h = Buffer.alloc(4); h[0] = (last ? 0x80 : 0) | type; h.writeUIntBE(body.length, 1, 3); return Buffer.concat([h, body]); }
function streaminfo(rate = 48000, channels = 2, depth = 24, samples = 96000) {
  const si = Buffer.alloc(34);
  si.writeUInt16BE(4096, 0); si.writeUInt16BE(4096, 2);
  si[10] = (rate >> 12) & 0xff; si[11] = (rate >> 4) & 0xff;
  si[12] = ((rate & 0x0f) << 4) | (((channels - 1) & 0x07) << 1) | (((depth - 1) >> 4) & 0x01);
  si[13] = (((depth - 1) & 0x0f) << 4) | ((samples / 2 ** 32) & 0x0f);
  si.writeUInt32BE(samples >>> 0, 14);
  return si;
}
function flacPicture(img: Buffer, mime = "image/png", w = 4, h = 4) {
  const m = lat(mime);
  return Buffer.concat([u32be(3), u32be(m.length), m, u32be(0), u32be(w), u32be(h), u32be(24), u32be(0), u32be(img.length), img]);
}

function box(type: string, ...children: Buffer[]) { const body = Buffer.concat(children); return Buffer.concat([u32be(body.length + 8), lat(type), body]); }
function data(kind: number, payload: Buffer) { return box("data", u32be(kind), u32be(0), payload); }
function full(type: string, body: Buffer) { return box(type, Buffer.alloc(4), body); }
function mvhd(timescale: number, duration: number) { const b = Buffer.alloc(96); b.writeUInt32BE(timescale, 12); b.writeUInt32BE(duration, 16); return box("mvhd", b); }

function oggPage(serial: number, seq: number, packets: Buffer[], flags = 0) {
  const lacing: number[] = [];
  for (const p of packets) { let n = p.length; while (n >= 255) { lacing.push(255); n -= 255; } lacing.push(n); }
  const h = Buffer.alloc(27);
  h.write("OggS", 0, "latin1"); h[5] = flags; h.writeUInt32LE(serial, 14); h.writeUInt32LE(seq, 18); h[26] = lacing.length;
  return Buffer.concat([h, Buffer.from(lacing), ...packets]);
}

const entry = (t: ReadTagsResult, key: string) => t.entries.find((e) => e.key.toLowerCase() === key.toLowerCase())?.value;

// ---- reading ---------------------------------------------------------------------------------

test("a WAV with an ID3v2.3 chunk and an INFO list: every frame listed, the fields distilled", () => {
  const serato = frame3("GEOB", Buffer.concat([Buffer.from([0]), lat("application/octet-stream"), Buffer.from([0]), lat("serato"), Buffer.from([0]), lat("Serato Markers2"), Buffer.from([0]), Buffer.alloc(40, 1)]));
  const tag = id3([
    frame3("TIT2", text("Say Less")),
    frame3("TPE1", text("NHI – live", 1)),
    frame3("TALB", text("Say Less")),
    frame3("TBPM", text("128")),
    frame3("TKEY", text("8A")),
    frame3("TPE4", text("Remix Person")),
    frame3("TSRC", text("QZK6P2512345")),
    frame3("TCON", text("(35)")),
    frame3("TCOM", text("Benjamin Kulka")),
    frame3("TPUB", text("Self-released")),
    frame3("TYER", text("2026")), frame3("TDAT", text("0611")),
    frame3("TXXX", Buffer.concat([Buffer.from([0]), lat("INITIALKEY"), Buffer.from([0]), lat("8A")])),
    frame3("COMM", Buffer.concat([Buffer.from([0]), lat("eng"), Buffer.from([0]), lat("free download")])),
    frame3("IPLS", Buffer.concat([Buffer.from([0]), lat("producer"), Buffer.from([0]), lat("NHI"), Buffer.from([0])])),
    frame3("WOAF", lat("https://hypeddit.com/nhi-dj/say-less")),
    serato,
    apic(png(4, 4)),
  ]);
  const file = write("tagged.wav", wav([fmtChunk(), chunkLE("data", audioData(0.1)), info([["INAM", "Say Less"], ["IART", "NHI"], ["ISFT", "Logic"]]), chunkLE("id3 ", tag)]));
  const t = tags.readTags(file);
  assert.equal(t.format, "wav");
  assert.deepEqual(t.containers, ["riff-info", "id3v2.3"]);
  assert.equal(entry(t, "info:ISFT"), "Logic");
  assert.equal(entry(t, "id3:TPE1"), "NHI – live");
  assert.equal(entry(t, "id3:TCON"), "House");
  assert.equal(entry(t, "id3:IPLS:producer"), "NHI");
  assert.match(entry(t, "id3:GEOB:Serato Markers2")!, /serato · application\/octet-stream · 40 B/);
  assert.match(entry(t, "id3:APIC")!, /Front cover · image\/png · \d+ B · 4 × 4/);
  const f = t.fields;
  assert.equal(f.title, "Say Less");
  assert.equal(f.bpm, 128);
  assert.equal(f.key, "8A");
  assert.equal(f.remixer, "Remix Person");
  assert.equal(f.isrc, "QZK6P2512345");
  assert.equal(f.genre, "House");
  assert.equal(f.producers, "NHI");
  assert.equal(f.comment, "free download");
  assert.equal(f.date, "2026-11-06");
  assert.deepEqual(t.picture, { mime: "image/png", bytes: png().length, width: 4, height: 4, type: 3 });
  const pic = tags.readPicture(file);
  assert.ok(pic && pic.data.equals(png()), "readPicture returns the bytes");
  assert.deepEqual(tags.readTagsFromBuffer(fs.readFileSync(file)).fields, f, "the buffer reader agrees");
});

test("ID3v2.4 with UTF-8 and multiple values; ID3v2.2 with three-letter ids", () => {
  const v24 = id3([
    frame4("TIT2", text("Night Shift", 3)),
    frame4("TPE1", text("NHI\0Guest", 3)),
    frame4("TDRC", text("2026-12-04", 3)),
    frame4("TXXX", Buffer.concat([Buffer.from([3]), Buffer.from("ITUNESADVISORY", "utf8"), Buffer.from([0]), Buffer.from("1", "utf8")])),
  ], 4);
  const a = tags.readTags(write("v24.mp3", Buffer.concat([v24, mp3Audio(0.1)])));
  assert.deepEqual(a.containers, ["id3v2.4"]);
  assert.equal(a.fields.artist, "NHI; Guest");
  assert.equal(a.fields.date, "2026-12-04");
  assert.equal(a.fields.explicit, true);

  const v22 = id3([frame2("TT2", text("Old Tag")), frame2("TP1", text("NHI")), frame2("TBP", text("126"))], 2);
  const b = tags.readTags(write("v22.mp3", Buffer.concat([v22, mp3Audio(0.1)])));
  assert.deepEqual(b.containers, ["id3v2.2"]);
  assert.equal(b.fields.title, "Old Tag");
  assert.equal(b.fields.bpm, 126);
});

test("legacy TXXX key/BPM/remixer (an old ffmpeg AIFF write) are read as fallbacks", () => {
  const tx = (d: string, v: string) => frame3("TXXX", Buffer.concat([Buffer.from([0]), lat(d), Buffer.from([0]), lat(v)]));
  const tag = id3([tx("initialkey", "11B"), tx("bpm", "124"), tx("remixer", "Someone")]);
  const t = tags.readTags(write("legacy.aif", aiff([commChunk(10), chunkBE("SSND", Buffer.alloc(48)), chunkBE("ID3 ", tag)])));
  assert.deepEqual(tags.djTagsFromFields(t.fields), { key: "11B", bpm: "124", remixer: "Someone" });
  // and the music-metadata path
  const meta = { common: { bpm: 128 }, native: { "ID3v2.3": [{ id: "TXXX:initialkey", value: "8A" }, { id: "TXXX", value: { description: "REMIXER", text: ["X"] } }] } };
  assert.deepEqual(tags.readDjTags(meta), { key: "8A", bpm: "128", remixer: "X" });
});

test("an ID3v1.1 tail is read on its own and loses to an ID3v2 tag in front", () => {
  const only = tags.readTags(write("v1.mp3", Buffer.concat([mp3Audio(0.1), id3v1("Tail Title", "Tail Artist", 3, 35)])));
  assert.deepEqual(only.containers, ["id3v1.1"]);
  assert.equal(only.fields.track_number, 3);
  assert.equal(only.fields.genre, "House");
  const both = tags.readTags(write("both.mp3", Buffer.concat([id3([frame3("TIT2", text("Front Title"))]), mp3Audio(0.1), id3v1("Tail Title", "Tail Artist", 3, 35)])));
  assert.deepEqual(both.containers, ["id3v2.3", "id3v1.1"]);
  assert.equal(both.fields.title, "Front Title");
  assert.equal(both.fields.artist, "Tail Artist");
});

test("a FLAC Vorbis comment and PICTURE block, and a FLAC with an ID3 tag in front", () => {
  const vc = vorbis(["TITLE=Forest", "ARTIST=NHI", "BPM=124.5", "INITIALKEY=Abm", "REMIXER=R", "LABEL=NHI Recordings", "TRACKNUMBER=2/5", "ITUNESADVISORY=0"]);
  const body = Buffer.concat([lat("fLaC"), flacBlock(0, streaminfo()), flacBlock(4, vc), flacBlock(6, flacPicture(png(4, 4)), true), Buffer.alloc(200, 0xaa)]);
  const t = tags.readTags(write("a.flac", body));
  assert.equal(t.format, "flac");
  assert.deepEqual(t.containers, ["vorbis-comment"]);
  assert.equal(t.fields.bpm, 124.5);
  assert.equal(t.fields.key, "Abm");
  assert.equal(t.fields.remixer, "R");
  assert.equal(t.fields.publisher, "NHI Recordings");
  assert.equal(t.fields.track_total, 5);
  assert.equal(t.fields.explicit, false);
  assert.equal(t.picture?.width, 4);

  const prefixed = write("prefixed.bin", Buffer.concat([id3([frame3("TIT2", text("ID3 title"))]), body]));
  const p = tags.readTags(prefixed);
  assert.equal(p.format, "flac", "found from the bytes, whatever the extension");
  assert.deepEqual(p.containers, ["id3v2.3", "vorbis-comment"]);
  assert.equal(tags.sniffFormat(fs.readFileSync(prefixed)).ext, "flac");
  assert.equal(tags.probeAudioFile(prefixed)?.sample_rate, 48000);
});

test("an M4A ilst: text, tempo, track number, a freeform ISRC and the cover, with moov after mdat", () => {
  const ilst = box("ilst",
    box("©nam", data(1, Buffer.from("Anything You Want", "utf8"))),
    box("tmpo", data(21, u16be(127))),
    box("trkn", data(0, Buffer.concat([u16be(0), u16be(3), u16be(12), u16be(0)]))),
    box("rtng", data(21, Buffer.from([1]))),
    box("----", full("mean", lat("com.apple.iTunes")), full("name", lat("ISRC")), data(1, lat("QZK6P2500002"))),
    box("----", full("mean", lat("com.apple.iTunes")), full("name", lat("initialkey")), data(1, lat("5A"))),
    box("covr", data(14, png(4, 4))),
  );
  const file = write("a.m4a", Buffer.concat([box("ftyp", lat("M4A "), u32be(0)), box("mdat", Buffer.alloc(300, 0x11)), box("moov", mvhd(44100, 44100 * 3), box("udta", full("meta", ilst)))]));
  const t = tags.readTags(file);
  assert.equal(t.format, "mp4");
  assert.equal(t.fields.title, "Anything You Want");
  assert.equal(t.fields.bpm, 127);
  assert.equal(t.fields.key, "5A");
  assert.equal(t.fields.track_total, 12);
  assert.equal(t.fields.isrc, "QZK6P2500002");
  assert.equal(t.fields.explicit, true);
  assert.equal(t.picture?.mime, "image/png");
  assert.equal(tags.probeAudioFile(file)?.duration_seconds, 3, "the moov after mdat is found by seeking");
  assert.equal(tags.probeMp4(fs.readFileSync(file))?.duration_seconds, 3);
});

test("an Ogg Opus comment header, reassembled from its pages", () => {
  const head = Buffer.concat([lat("OpusHead"), Buffer.alloc(11)]);
  const comments = Buffer.concat([lat("OpusTags"), vorbis(["TITLE=Loop", "BPM=130"], "libopus 1.4")]);
  const t = tags.readTags(write("a.opus", Buffer.concat([oggPage(7, 0, [head], 2), oggPage(7, 1, [comments]), oggPage(7, 2, [Buffer.alloc(100, 3)])])));
  assert.equal(t.format, "opus");
  assert.equal(t.fields.bpm, 130);
});

test("bext loudness, an ACID tempo, and the AIFF text chunks", () => {
  const bext = Buffer.alloc(602 + 20);
  bext.write("Say Less master v3", 0, "latin1"); bext.writeUInt16LE(2, 346); bext.writeInt16LE(-1400, 412);
  bext.write("A=PCM,F=44100,W=24", 602, "latin1");
  const acid = Buffer.alloc(24); acid.writeUInt32LE(0x02, 0); acid.writeUInt16LE(69, 4); acid.writeUInt16LE(4, 16); acid.writeUInt16LE(4, 18); acid.writeFloatLE(126.0, 20);
  const w = tags.readTags(write("bext.wav", wav([fmtChunk(), chunkLE("bext", bext), chunkLE("acid", acid), chunkLE("data", audioData(0.1))])));
  assert.deepEqual(w.containers, ["bext", "acid"]);
  assert.equal(entry(w, "bext:loudness_integrated"), "-14.00");
  assert.equal(entry(w, "acid:root"), "A4");
  assert.equal(w.fields.bpm, 126);
  assert.equal(w.fields.title, "Say Less master v3");

  const a = tags.readTags(write("text.aif", aiff([commChunk(4410), chunkBE("NAME", lat("Madeleine")), chunkBE("AUTH", lat("NHI")), chunkBE("(c) ", lat("2026 NHI")), chunkBE("SSND", Buffer.alloc(8 + 4410 * 4))])));
  assert.equal(a.format, "aiff");
  assert.deepEqual(a.containers, ["aiff-text"]);
  assert.equal(a.fields.title, "Madeleine");
  assert.equal(a.fields.copyright, "2026 NHI");
});

test("a file with no tags, or no audio at all, is a fact, not an error", () => {
  const bare = tags.readTags(write("bare.wav", wav([chunkLE("JUNK", Buffer.alloc(28)), fmtChunk(), chunkLE("data", audioData(0.1))])));
  assert.deepEqual(bare.containers, []);
  assert.equal(bare.fields.bpm, null);
  assert.equal(bare.picture, null);
  assert.deepEqual(tags.readTags(write("junk.bin", Buffer.from("nothing here at all"))).entries, []);
  assert.deepEqual(tags.readTags(write("trunc.wav", Buffer.concat([lat("RIFF"), u32le(1000), lat("WAVE"), lat("LIST"), u32le(500)]))).entries, []);
});

// ---- writing ---------------------------------------------------------------------------------

const FIELDS: TagFields = {
  title: "Madeleine [NHI Flip]", version: "NHI Flip", artist: "NHI", album_artist: "NHI", album: "Madeleine [NHI Flip]",
  remixer: "NHI", original_artist: "madeleine", genre: "Tech House", bpm: 138, key: "A min", isrc: "QZK6P2512345",
  writers: "Benjamin Kulka", producers: "NHI", publisher: "Self-released", year: "2026", date: "2026-11-06",
  track_number: 1, track_total: 1, comment: "NHI flip. Free download.", copyright: "℗ 2026 NHI",
  url: "https://hypeddit.com/nhi-dj/madeleine", artist_url: "https://nhi-dj.com", explicit: true, length_ms: 139130, software: "audio-tags test",
};
const PIC = { mime: "image/png", data: png(4, 4), width: 4, height: 4 };

async function tagged(name: string, pic: typeof PIC | null = PIC, fields: TagFields = FIELDS) {
  const p = tags.planTaggedCopy(src(name), fields, pic);
  assert.equal(p.ok, true, p.ok ? "" : p.reason);
  const out = src(`tagged-${name}`);
  await tags.writePlan(p, src(name), out);
  assert.equal(fs.statSync(out).size, p.ok ? p.length : -1);
  assert.deepEqual(fs.readdirSync(TMP).filter((n) => n.endsWith(".part")), [], "no temporary file left");
  return { out, plan: p, back: tags.readTags(out) };
}
function expectFields(f: ReadTagsResult["fields"]) {
  assert.equal(f.title, FIELDS.title);
  assert.equal(f.bpm, 138);
  assert.equal(f.key, "A min");
  assert.equal(f.remixer, "NHI");
  assert.equal(f.isrc, "QZK6P2512345");
  assert.equal(f.producers, "NHI");
  assert.equal(f.date, "2026-11-06");
  assert.equal(f.copyright, "℗ 2026 NHI");
  assert.equal(f.explicit, true);
}
function chunksOf(buf: Buffer, be: boolean): [string, Buffer][] {
  const out: [string, Buffer][] = [];
  let i = 12;
  while (i + 8 <= buf.length) {
    const id = buf.toString("latin1", i, i + 4);
    const size = be ? buf.readUInt32BE(i + 4) : buf.readUInt32LE(i + 4);
    out.push([id, buf.subarray(i + 8, i + 8 + size)]);
    i += 8 + size + (size % 2);
  }
  return out;
}

test("a tagged WAV copy: the audio to the byte, every field back, the old INFO gone, a Serato frame kept", async () => {
  const serato = frame3("GEOB", Buffer.concat([Buffer.from([0]), lat("application/octet-stream"), Buffer.from([0]), Buffer.from([0]), lat("Serato BeatGrid"), Buffer.from([0]), Buffer.alloc(24, 7)]));
  const oldTag = id3([frame3("TIT2", text("wrong title")), frame3("TBPM", text("99")), serato]);
  const audio = audioData(1.5, 48000, 24);
  const original = wav([chunkLE("JUNK", Buffer.alloc(28)), fmtChunk(48000, 24), chunkLE("data", audio), info([["INAM", "wrong title"]]), chunkLE("id3 ", oldTag)]);
  write("orig.wav", original);
  const { out, back } = await tagged("orig.wav");
  const copy = fs.readFileSync(out);
  assert.equal(copy.readUInt32LE(4), copy.length - 8);
  const after = chunksOf(copy, false);
  assert.deepEqual(after.map((c) => c[0]), ["JUNK", "fmt ", "data", "LIST", "id3 "]);
  assert.ok(after[2][1].equals(audio), "the audio is the original to the byte");
  assert.deepEqual(back.containers, ["riff-info", "id3v2.3"]);
  expectFields(back.fields);
  assert.equal(entry(back, "info:ISFT"), "audio-tags test");
  assert.match(entry(back, "id3:GEOB:Serato BeatGrid")!, /24 B/);
  assert.equal(back.entries.filter((e) => e.key === "id3:TIT2").length, 1);
  const probe = tags.probeAudioFile(out);
  assert.equal(probe?.sample_rate, 48000);
  assert.equal(probe?.bit_depth, 24);
  assert.equal(Number(probe?.duration_seconds?.toFixed(3)), 1.5);
});

test("a tagged AIFF copy: text chunks and an ID3 chunk, SSND untouched", async () => {
  const ssnd = Buffer.concat([Buffer.alloc(8), audioData(0.5)]);
  write("orig.aif", aiff([commChunk(22050), chunkBE("NAME", lat("old name")), chunkBE("SSND", ssnd), chunkBE("ID3 ", id3([frame3("TIT2", text("old"))]))]));
  const { out, back } = await tagged("orig.aif");
  const after = chunksOf(fs.readFileSync(out), true);
  assert.deepEqual(after.map((c) => c[0]), ["COMM", "SSND", "NAME", "AUTH", "ANNO", "(c) ", "ID3 "]);
  assert.ok(after[1][1].equals(ssnd));
  expectFields(back.fields);
  assert.equal(tags.probeAudioFile(out)?.sample_rate, 44100);
});

test("a tagged MP3 copy: a new ID3v2.3 in front, a new ID3v1 behind, the frames between untouched", async () => {
  const audio = mp3Audio(1);
  write("orig.mp3", Buffer.concat([id3([frame3("TIT2", text("old"))]), audio, id3v1("old", "old", 9, 17)]));
  const { out, back, plan } = await tagged("orig.mp3");
  const copy = fs.readFileSync(out);
  const tagLen = plan.ok ? (plan.parts[0] as Buffer).length : 0;
  assert.ok(copy.subarray(tagLen, copy.length - 128).equals(audio));
  assert.deepEqual(back.containers, ["id3v2.3", "id3v1.1"]);
  expectFields(back.fields);
  const probe = tags.probeAudioFile(out);
  assert.equal(probe?.sample_rate, 44100);
  assert.equal(Number(probe?.duration_seconds?.toFixed(2)), 1, "the ID3v1 tail is not counted as audio");
});

test("a tagged FLAC copy: STREAMINFO kept, the vendor kept, padding last; an old picture kept when none is given", async () => {
  const si = streaminfo(44100, 2, 16, 44100);
  const frames = Buffer.alloc(500, 0xcc);
  write("orig.flac", Buffer.concat([lat("fLaC"), flacBlock(0, si), flacBlock(4, vorbis(["TITLE=old"])), flacBlock(6, flacPicture(png(8, 8), "image/png", 8, 8)), flacBlock(1, Buffer.alloc(100), true), frames]));
  const { out, back } = await tagged("orig.flac");
  const copy = fs.readFileSync(out);
  assert.ok(copy.subarray(copy.length - frames.length).equals(frames));
  assert.ok(copy.subarray(8, 42).equals(si));
  assert.equal(entry(back, "vc:VENDOR"), "reference libFLAC 1.4.3");
  expectFields(back.fields);
  assert.equal(back.picture?.width, 4, "the new picture replaced the old");
  assert.equal(back.entries.filter((e) => e.key === "vc:PICTURE").length, 1);

  const kept = await tagged("orig.flac", null);
  assert.equal(kept.back.picture?.width, 8, "with no new picture the old one stays");
});

test("writeTags tags in place through a temp file; a format that cannot be tagged says so", async () => {
  const file = write("inplace/song.wav", wav([fmtChunk(), chunkLE("data", audioData(0.1)), chunkLE("id3 ", id3([frame3("TKEY", text("1A")), frame3("TBPM", text("100"))]))]));
  await tags.writeTags(file, { title: "In Place", key: "4B" });
  let t = tags.readTags(file);
  assert.equal(t.fields.title, "In Place");
  assert.equal(t.fields.key, "4B");
  assert.equal(t.fields.bpm, 100, "a field not given keeps the old frame");
  await tags.writeTags(file, { bpm: null }, null, { clearBlank: true });
  t = tags.readTags(file);
  assert.equal(t.fields.bpm, null, "clearBlank removes it");
  assert.equal(t.fields.key, "4B");
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["song.wav"]);

  await assert.rejects(tags.writeTaggedCopy(file, file, { title: "x" }), /cannot be written over its original/);
  assert.equal(tags.canTag("audio/mp4"), false);
  assert.equal(tags.canTag("audio/aiff"), true);
  assert.equal(tags.canTag("flac"), true);
  const no = tags.planTaggedCopy(src("a.m4a"), FIELDS, null);
  assert.equal(no.ok, false);
  assert.match(no.ok ? "" : no.reason, /WAV, AIFF, MP3 and FLAC, not M4A/);
});

test("a failed write leaves the destination as it was and no temp file", async () => {
  const srcFile = write("fail/src.wav", wav([fmtChunk(), chunkLE("data", audioData(0.1))]));
  const dest = write("fail/dest.wav", Buffer.from("precious"));
  const plan = tags.planTaggedCopy(srcFile, { title: "t" });
  assert.ok(plan.ok);
  const broken = { ...plan, parts: [...plan.parts, { start: 0, end: 10 }], length: plan.length }; // length now wrong
  await assert.rejects(tags.writePlan(broken, srcFile, dest), /not the planned/);
  assert.equal(fs.readFileSync(dest, "utf8"), "precious");
  assert.deepEqual(fs.readdirSync(path.dirname(dest)).sort(), ["dest.wav", "src.wav"]);
});

// ---- probes, sniffing, image size ---------------------------------------------------------------

test("probes: WAV, AIFF, FLAC, MP3 (behind a 1.2 MB tag), MP4; image sizes", () => {
  assert.deepEqual(tags.probeWav(wav([fmtChunk(44100, 16, 2), chunkLE("data", audioData(2))])), { format: "wav", channels: 2, sample_rate: 44100, bit_depth: 16, duration_seconds: 2 });
  const a = tags.probeAiff(aiff([commChunk(88200), chunkBE("SSND", Buffer.alloc(16))]));
  assert.equal(a?.duration_seconds, 2);
  assert.equal(a?.sample_rate, 44100);
  const fl = tags.probeFlac(Buffer.concat([lat("fLaC"), flacBlock(0, streaminfo(48000, 2, 24, 96000), true)]));
  assert.deepEqual(fl, { format: "flac", sample_rate: 48000, channels: 2, bit_depth: 24, duration_seconds: 2 });
  const big = Buffer.concat([id3([apic(Buffer.concat([png(10, 10), Buffer.alloc(1_200_000)]))]), mp3Audio(3)]);
  const f = write("bigtag.mp3", big);
  const p = tags.probeAudioFile(f);
  assert.equal(p?.format, "mp3");
  assert.equal(p?.bitrate_kbps, 128);
  assert.equal(Number(p?.duration_seconds?.toFixed(2)), 3);
  assert.equal(tags.probeAudio(big.subarray(0, 1 << 20), big.length), null, "a 1 MB window alone cannot see past the tag");

  assert.deepEqual(tags.imageSize(png(3000, 2000)), { width: 3000, height: 2000 });
  const gif = Buffer.alloc(30); gif.write("GIF89a", 0, "latin1"); gif.writeUInt16LE(640, 6); gif.writeUInt16LE(480, 8);
  assert.deepEqual(tags.imageSize(gif), { width: 640, height: 480 });
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), u16be(16), Buffer.alloc(14), Buffer.from([0xff, 0xc0]), u16be(17), Buffer.from([8]), u16be(1080), u16be(1920), Buffer.alloc(12)]);
  assert.deepEqual(tags.imageSize(jpg), { width: 1920, height: 1080 });
  assert.equal(tags.imageSize(Buffer.alloc(40)), null);
});

test("sniffing: containers, archives, URLs and content types", async () => {
  assert.deepEqual(tags.sniffFormat(wav([fmtChunk()])), { ext: "wav", lossless: true });
  assert.deepEqual(tags.sniffFormat(aiff([], "AIFC")), { ext: "aifc", lossless: true });
  assert.deepEqual(tags.sniffFormat(mp3Audio(0.01)), { ext: "mp3", lossless: false });
  assert.deepEqual(tags.sniffFormat(box("ftyp", lat("M4A "))), { ext: "m4a", lossless: null });
  assert.deepEqual(tags.sniffFormat(Buffer.from("PK\x03\x04aaaaaaaaaaaa", "latin1")), { ext: "zip", lossless: null });
  assert.deepEqual(tags.sniffAudio(Buffer.from("PK\x03\x04aaaaaaaaaaaa", "latin1")), { ext: null, lossless: null });
  assert.deepEqual(tags.sniffFormat(Buffer.from("hello world, really")), { ext: null, lossless: null });
  assert.equal(tags.extFromUrlOrType("https://x.com/a/track.AIF?sig=abc.mp3"), "aiff");
  assert.equal(tags.extFromUrlOrType("https://x.com/download?id=1", "audio/x-wav; charset=binary"), "wav");
  assert.equal((await tags.sniffFile(src("a.flac"))).ext, "flac");
});

// ---- AIFF repair and integrity -------------------------------------------------------------------

function aifc(compType: Buffer, ssndBody: Buffer, frames: number, channels = 2) {
  const comm = Buffer.concat([commBody(frames, 44100, 16, channels), compType, Buffer.from([0, 0])]);
  return aiff([chunkBE("COMM", comm), chunkBE("SSND", Buffer.concat([Buffer.alloc(8), ssndBody]))], "AIFC");
}
function sine(seconds: number, le: boolean, channels = 2) {
  const n = Math.round(44100 * seconds);
  const b = Buffer.alloc(n * 2 * channels);
  for (let i = 0; i < n; i++) {
    const v = Math.round(12000 * Math.sin((2 * Math.PI * 220 * i) / 44100));
    for (let c = 0; c < channels; c++) {
      if (le) b.writeInt16LE(v, (i * channels + c) * 2);
      else b.writeInt16BE(v, (i * channels + c) * 2);
    }
  }
  return b;
}

test("AIFC header repair: diagnosed, rewritten through a temp file, a no-op the second time", async () => {
  const bad = write("repair/bad.aifc", aifc(Buffer.from([1, 0, 0, 0]), Buffer.alloc(400), 100));
  const d = await tags.diagnoseAiffHeader(bad);
  assert.equal(d.kind, "invalid-compression-type");
  assert.equal(d.compressionTypeOffset, 12 + 8 + 18);
  const before = fs.readFileSync(bad);
  assert.deepEqual(await tags.repairAiffHeader(bad), { repaired: true, offset: 38, was: "\x01\x00\x00\x00" });
  const after = fs.readFileSync(bad);
  assert.equal(after.toString("latin1", 38, 42), "NONE");
  assert.ok(after.subarray(42).equals(before.subarray(42)) && after.subarray(0, 38).equals(before.subarray(0, 38)), "nothing else changed");
  assert.equal((await tags.repairAiffHeader(bad)).repaired, false);
  assert.deepEqual(fs.readdirSync(path.dirname(bad)), ["bad.aifc"]);
  assert.equal((await tags.diagnoseAiffHeader(write("repair/plain.aif", aiff([commChunk(1)])))).kind, "ok");
  assert.equal((await tags.diagnoseAiffHeader(src("orig.wav"))).kind, "not-aiff");
  await assert.rejects(tags.repairAiffHeader(src("orig.wav")), /Cannot repair/);
});

test("AIFF integrity: native order ok, byte-swapped PCM caught, sowt honoured", async () => {
  const good = write("int/good.aif", aiff([commChunk(44100 * 2), chunkBE("SSND", Buffer.concat([Buffer.alloc(8), sine(2, false)]))]));
  assert.deepEqual(await tags.checkAiffIntegrity(good), { status: "ok" });
  const swapped = write("int/swapped.aif", aiff([commChunk(44100 * 2), chunkBE("SSND", Buffer.concat([Buffer.alloc(8), sine(2, true)]))]));
  const r = await tags.checkAiffIntegrity(swapped);
  assert.equal(r.status, "byte_swapped");
  const sowt = write("int/sowt.aifc", aifc(lat("sowt"), sine(2, true), 44100 * 2));
  assert.deepEqual(await tags.checkAiffIntegrity(sowt), { status: "ok" });
  const fl = write("int/float.aifc", aifc(lat("fl32"), sine(2, true), 44100 * 2));
  assert.equal((await tags.checkAiffIntegrity(fl)).status, "unknown");
  assert.equal((await tags.checkAiffIntegrity(src("orig.wav"))).status, "unknown");
});

// ---- the walk -----------------------------------------------------------------------------------

test("walkAudioFiles: recursive, audio extensions only, dot-entries skipped, errors reported", async () => {
  const root = path.join(TMP, "walk");
  for (const p of ["a.wav", "B.MP3", "sub/c.flac", "sub/deeper/d.aif", "notes.txt", ".hidden/e.wav", "sub/.f.wav"]) {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), "x");
  }
  const found = (await tags.walkAudioFiles(root)).map((p) => path.relative(root, p).split(path.sep).join("/")).sort();
  assert.deepEqual(found, ["B.MP3", "a.wav", "sub/c.flac", "sub/deeper/d.aif"]);
  const errors: string[] = [];
  assert.deepEqual(await tags.walkAudioFiles(path.join(root, "nope"), { onError: (d) => errors.push(d) }), []);
  assert.equal(errors.length, 1);
  assert.ok(tags.AUDIO_EXTS.has(".m4a"));
  assert.equal(tags.isAudioPath("x/Y.AIFF"), true);
});

test("the CommonJS build loads and reads the same", () => {
  const require = createRequire(path.join(process.cwd(), "package.json"));
  const cjs = require("./dist/cjs/index.js") as typeof tags;
  assert.equal(typeof cjs.readTags, "function");
  assert.deepEqual(cjs.readTags(src("a.flac")).fields, tags.readTags(src("a.flac")).fields);
});
