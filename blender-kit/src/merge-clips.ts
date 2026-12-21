// Merge Meshy's animation GLBs into a rigged GLB as named clips, without Blender (ported from Starfall's
// tools/model-sprite/merge-clips.mjs, Dec 2026).
//
// Every Meshy clip file carries the same skeleton as the rigged file, so each animation's channels are re-pointed
// at the rigged file's nodes by bone name and its keyframe data appended to the binary chunk. The rigged file's own
// clip (Meshy's one-frame bind pose) is dropped. A Blender NLA export flattened every clip to two keyframes (a
// T-pose in three.js); this keeps the keyframes exactly as Meshy made them.
import { readFileSync, writeFileSync } from "node:fs";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

export interface Glb {
  json: Json;
  bin: Buffer;
}

export function parseGlb(buf: Buffer): Glb {
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
  const binStart = 20 + jsonLen;
  const bin = binStart < buf.length ? buf.subarray(binStart + 8, binStart + 8 + buf.readUInt32LE(binStart)) : Buffer.alloc(0);
  return { json, bin };
}

export function readGlb(path: string): Glb {
  return parseGlb(readFileSync(path));
}

export function encodeGlb(json: Json, bin: Buffer): Buffer {
  const pad = (b: Buffer, fill: number) => (b.length % 4 ? Buffer.concat([b, Buffer.alloc(4 - (b.length % 4), fill)]) : b);
  const jsonBuf = pad(Buffer.from(JSON.stringify(json)), 0x20);
  const binBuf = pad(bin, 0);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binBuf.length, 8);
  const chunk = (b: Buffer, type: number) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(b.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, b]);
  };
  return Buffer.concat([header, chunk(jsonBuf, 0x4e4f534a), chunk(binBuf, 0x004e4942)]);
}

export interface ClipSource {
  /** The clip's name in the output (walk, idle, chop…). */
  name: string;
  /** A GLB holding the animation (Meshy's walking/running/animation file). */
  file: string;
  /** Which animation in that file: an index or a name; default the first. */
  select?: string | number;
}

export interface MergeClipsOptions {
  /** Clip names whose root motion is stripped: the Hips' horizontal drift removed and re-centred on the rest pose. */
  inplace?: string[];
  /** One line per clip, as the old script printed them. */
  log?: (line: string) => void;
}

export interface MergedClip {
  name: string;
  channels: number;
  keyframes: number;
  retargeted: boolean;
  /** Rest-height ratio applied to the Hips track when retargeted. */
  ratio?: number;
  inplace: boolean;
}

/** Parse `name=file.glb`, `name=file.glb#3`, `name=file.glb#Charged_Axe_Chop`. */
export function parseClipSpec(spec: string): ClipSource {
  const eq = spec.indexOf("=");
  if (eq < 1) throw new Error(`Not a clip spec (name=file.glb[#sel]): ${spec}`);
  const name = spec.slice(0, eq);
  const [file, sel] = spec.slice(eq + 1).split("#");
  if (!file) throw new Error(`No file in clip spec: ${spec}`);
  return { name, file, select: sel === undefined ? undefined : /^\d+$/.test(sel) ? Number(sel) : sel };
}

type Quat = [number, number, number, number];
const qmul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qinv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const qrot = (q: Quat, v: number[]): number[] => {
  const p = qmul(qmul(q, [v[0]!, v[1]!, v[2]!, 0]), qinv(q));
  return [p[0], p[1], p[2]];
};
const parents = (json: Json): Map<number, number> => {
  const out = new Map<number, number>();
  (json.nodes as Json[]).forEach((n, i) => (n.children ?? []).forEach((c: number) => out.set(c, i)));
  return out;
};

/**
 * A clip whose bones hang under a parent node (the armature) turned or moved differently from the target's has the
 * top bones' tracks re-expressed in the target parent's frame (local' = P_dst⁻¹ · P_src · local), so the world pose is
 * the same. Meshy's animation-library files for quadrupeds come Z-up (armature +90° about X, the root bone −90°) while
 * the rig and its walk/run are Y-up: merged as they were, the animal lay on its side half underground. Edits the
 * clip's binary in place; returns the bones it re-expressed.
 */
function reframe(clip: Glb, anim: Json, base: Json, nodeByName: Map<string, number>): string[] {
  const srcParent = parents(clip.json);
  const dstParent = parents(base);
  const animated = new Set<number>(anim.channels.map((ch: Json) => ch.target.node));
  const done = new Set<number>();
  const out: string[] = [];
  const frame = (n: Json | undefined) => ({ r: (n?.rotation ?? [0, 0, 0, 1]) as Quat, t: (n?.translation ?? [0, 0, 0]) as number[] });
  const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-5);
  for (const node of animated) {
    const p = srcParent.get(node);
    if (p !== undefined && animated.has(p)) continue; // a child of an animated bone is relative to it: unchanged
    const name = clip.json.nodes[node].name;
    const target = nodeByName.get(name);
    if (target === undefined) continue;
    const src = frame(p === undefined ? undefined : clip.json.nodes[p]);
    const dp = dstParent.get(target);
    const dst = frame(dp === undefined ? undefined : base.nodes[dp]);
    if (near(src.r, dst.r) && near(src.t, dst.t)) continue;
    const q = qmul(qinv(dst.r), src.r);
    for (const ch of anim.channels) {
      if (ch.target.node !== node) continue;
      const ai = anim.samplers[ch.sampler].output;
      if (done.has(ai)) continue;
      done.add(ai);
      const acc = clip.json.accessors[ai];
      const view = clip.json.bufferViews[acc.bufferView];
      const off = clip.bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
      if (ch.target.path === "rotation") {
        const f = new Float32Array(clip.bin.buffer, off, acc.count * 4);
        for (let i = 0; i < acc.count; i++) f.set(qmul(q, Array.from(f.subarray(i * 4, i * 4 + 4)) as Quat), i * 4);
      } else if (ch.target.path === "translation") {
        const f = new Float32Array(clip.bin.buffer, off, acc.count * 3);
        for (let i = 0; i < acc.count; i++) {
          const w = qrot(src.r, Array.from(f.subarray(i * 3, i * 3 + 3))).map((v, k) => v + src.t[k]! - dst.t[k]!);
          f.set(qrot(qinv(dst.r), w), i * 3);
        }
      }
    }
    out.push(name);
  }
  return out;
}

/** Merge clips into a rigged GLB (in memory). `load` reads a clip file (default readGlb). */
export function mergeClipsGlb(
  base: Glb,
  clips: ClipSource[],
  o: MergeClipsOptions = {},
  load: (file: string) => Glb = readGlb,
): { glb: Buffer; clips: MergedClip[] } {
  const log = o.log ?? (() => {});
  const inplace = new Set(o.inplace ?? []);
  const j = JSON.parse(JSON.stringify(base.json));
  const nodeByName = new Map<string, number>(j.nodes.map((n: Json, i: number) => [n.name, i]));
  const chunks: Buffer[] = [base.bin];
  let binLen = base.bin.length;
  j.animations = [];
  j.bufferViews ??= [];
  j.accessors ??= [];
  const merged: MergedClip[] = [];

  for (const c of clips) {
    const clip = load(c.file);
    const anims: Json[] = clip.json.animations ?? [];
    const sel = c.select;
    const anim = sel === undefined ? anims[0] : typeof sel === "number" ? anims[sel] : anims.find((a) => a.name === sel);
    if (!anim) throw new Error(`${c.file}: no animation ${sel ?? ""} (has: ${anims.map((a) => a.name).join(", ")})`);
    clip.bin = Buffer.from(clip.bin);
    const reframed = reframe(clip, anim, j, nodeByName);
    if (reframed.length) log(`clip ${c.name}: ${reframed.join(", ")} re-expressed in the rig's armature frame`);
    // Retarget: a clip made on ANOTHER rig (its Hips rest differs from the target's, e.g. the villager's clips on the
    // taller minotaur) keeps only its bone rotations plus the Hips track scaled by the rest heights' ratio. Its other
    // bones' translation/scale tracks are the source rig's bone lengths and would squash the target's skeleton into it.
    const srcHips = clip.json.nodes.find((n: Json) => n.name === "Hips")?.translation;
    const dstHips = j.nodes[nodeByName.get("Hips") ?? -1]?.translation;
    const foreign = !!(srcHips && dstHips && Math.abs(srcHips[1] - dstHips[1]) > Math.abs(dstHips[1]) * 0.01);
    let ratio: number | undefined;
    if (foreign) {
      clip.bin = Buffer.from(clip.bin);
      ratio = dstHips[1] / srcHips[1];
      const hipsT = anim.channels.find((ch: Json) => clip.json.nodes[ch.target.node].name === "Hips" && ch.target.path === "translation");
      if (hipsT) {
        const acc = clip.json.accessors[anim.samplers[hipsT.sampler].output];
        const view = clip.json.bufferViews[acc.bufferView];
        const f = new Float32Array(clip.bin.buffer, clip.bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0), acc.count * 3);
        for (let i = 0; i < f.length; i++) f[i]! *= ratio;
      }
      log(`clip ${c.name}: retargeted from another rig (Hips ×${ratio.toFixed(3)}, rotations only)`);
    }
    const isInplace = inplace.has(c.name);
    if (isInplace) {
      clip.bin = Buffer.from(clip.bin);
      const hips = anim.channels.find((ch: Json) => clip.json.nodes[ch.target.node].name === "Hips" && ch.target.path === "translation");
      const rest = j.nodes[nodeByName.get("Hips") ?? -1]?.translation;
      if (hips && rest) {
        const acc = clip.json.accessors[anim.samplers[hips.sampler].output];
        const view = clip.json.bufferViews[acc.bufferView];
        const f = new Float32Array(clip.bin.buffer, clip.bin.byteOffset + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0), acc.count * 3);
        const n = acc.count;
        for (const k of [0, 2]) {
          const drift = f[(n - 1) * 3 + k]! - f[k]!;
          let mean = 0;
          for (let i = 0; i < n; i++) mean += f[i * 3 + k]! - (drift * i) / Math.max(1, n - 1);
          mean /= n;
          for (let i = 0; i < n; i++) f[i * 3 + k]! += -(drift * i) / Math.max(1, n - 1) - mean + rest[k];
        }
        log(`clip ${c.name}: root motion removed (in place)`);
      }
    }
    const accessorMap = new Map<number, number>();
    const copyAccessor = (ai: number): number => {
      const known = accessorMap.get(ai);
      if (known !== undefined) return known;
      const acc = clip.json.accessors[ai];
      const view = clip.json.bufferViews[acc.bufferView];
      const bytes = clip.bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength);
      const align = (4 - (binLen % 4)) % 4;
      if (align) {
        chunks.push(Buffer.alloc(align));
        binLen += align;
      }
      j.bufferViews.push({ buffer: 0, byteOffset: binLen, byteLength: bytes.length });
      chunks.push(Buffer.from(bytes));
      binLen += bytes.length;
      j.accessors.push({ ...acc, bufferView: j.bufferViews.length - 1, byteOffset: acc.byteOffset ?? 0 });
      accessorMap.set(ai, j.accessors.length - 1);
      return j.accessors.length - 1;
    };
    const samplers = anim.samplers.map((s: Json) => ({ ...s, input: copyAccessor(s.input), output: copyAccessor(s.output) }));
    const channels: Json[] = [];
    for (const ch of anim.channels) {
      const boneName = clip.json.nodes[ch.target.node].name;
      const node = nodeByName.get(boneName);
      if (node === undefined) continue;
      if (foreign && ch.target.path !== "rotation" && !(boneName === "Hips" && ch.target.path === "translation")) continue;
      channels.push({ sampler: ch.sampler, target: { node, path: ch.target.path } });
    }
    j.animations.push({ name: c.name, samplers, channels });
    const keyframes = clip.json.accessors[anim.samplers[0].input].count;
    log(`clip ${c.name}: ${channels.length} channels, ${keyframes} keyframes`);
    merged.push({ name: c.name, channels: channels.length, keyframes, retargeted: foreign, ratio, inplace: isInplace });
  }

  const bin = Buffer.concat(chunks);
  j.buffers = [{ byteLength: bin.length }];
  return { glb: encodeGlb(j, bin), clips: merged };
}

/** Merge clips into a rigged GLB file and write `out`. Logs the old script's lines, ending with "wrote …". */
export function mergeClips(rigged: string, out: string, clips: ClipSource[], o: MergeClipsOptions = {}) {
  const base = readGlb(rigged);
  const r = mergeClipsGlb(base, clips, o);
  writeFileSync(out, r.glb);
  const binBytes = parseGlb(r.glb).json.buffers[0].byteLength as number;
  (o.log ?? (() => {}))(`wrote ${out} (${(binBytes / 1e6).toFixed(2)} MB bin)`);
  return { out, bytes: r.glb.length, clips: r.clips };
}
