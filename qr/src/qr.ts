// A QR code (ISO/IEC 18004) in byte mode: any text as UTF-8, versions 1 to 40, error correction L, M, Q or H, the
// mask of the eight that scores best. No dependencies, no node:* imports, no DOM types: a browser, a Vite app and
// Node all load it, and the toejam page takes the same code as a plain script (dist/qr.global.js, a `QR` global).
//
// qrMatrix gives the grid (true for a dark module, no quiet zone); qrSvg, qrSvgDataUrl, drawQr, qrPngDataUrl and
// qrTerminal draw it. This file has no imports on purpose: scripts/global.mjs wraps its CommonJS build as it is.

export type QrLevel = "L" | "M" | "Q" | "H";

/** A QR code's modules, row by row: `matrix[y][x]`, true for dark. No quiet zone. */
export type QrMatrix = boolean[][];

export interface QrOptions {
  /** Error correction: L 7 %, M 15 %, Q 25 %, H 30 % of the code can be lost. Default M. */
  level?: QrLevel;
  /** The smallest version (1–40) to use; a bigger one is picked when the text needs it. Default 1. */
  minVersion?: number;
  /** The biggest version (1–40) allowed; longer text throws. Default 40. */
  maxVersion?: number;
  /** One mask (0–7) instead of the best-scoring one. For tests and fixed vectors. */
  mask?: number;
  /**
   * Raise the error correction while the code stays the same version (M becomes Q or H when there's room).
   * More of the code can be damaged or covered and it still scans. Default false.
   */
  boostLevel?: boolean;
}

/** What qrEncode works out on the way: the version, the level actually used, the mask, and the grid. */
export interface QrCode {
  version: number;
  level: QrLevel;
  mask: number;
  /** Modules per side: 17 + 4 × version. */
  size: number;
  matrix: QrMatrix;
}

/* ------------------------------------------------------------ the tables (ISO/IEC 18004 Table 9) */

const LEVELS: QrLevel[] = ["L", "M", "Q", "H"];

// Per version 1–40 (index 0 unused): error-correction codewords per block, and the number of blocks.
const EC_PER_BLOCK: Record<QrLevel, number[]> = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const BLOCKS: Record<QrLevel, number[]> = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};

/** The two format bits per level (ISO's Table 12): L 01, M 00, Q 11, H 10. */
const FORMAT_BITS: Record<QrLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

/** Modules left for data and error correction once the function patterns are drawn. */
function rawModules(version: number): number {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}

/** Codewords for data (not error correction) in a version at a level. */
export function dataCodewords(version: number, level: QrLevel): number {
  return Math.floor(rawModules(version) / 8) - EC_PER_BLOCK[level][version]! * BLOCKS[level][version]!;
}

/** The most bytes (UTF-8) a version holds at a level: v1-L 17, v40-L 2953, v40-H 1273. */
export function qrCapacity(version: number, level: QrLevel = "M"): number {
  checkVersion(version);
  const bits = dataCodewords(version, level) * 8 - 4 - (version < 10 ? 8 : 16);
  return Math.floor(bits / 8);
}

/** The alignment pattern centres of a version, the same list on both axes. */
export function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const out: number[] = [];
  for (let pos = version * 4 + 10; out.length < count - 1; pos -= step) out.unshift(pos);
  out.unshift(6);
  return out;
}

function checkVersion(v: number) {
  if (!Number.isInteger(v) || v < 1 || v > 40) throw new RangeError(`A QR version is 1 to 40, not ${v}.`);
}

/* ------------------------------------------------------------ GF(256) and Reed–Solomon */

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!;
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);

const generators = new Map<number, number[]>();
/** The Reed–Solomon generator polynomial of degree n, highest power first, monic. */
function generator(n: number): number[] {
  const known = generators.get(n);
  if (known) return known;
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array<number>(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j]! ^= g[j]!;
      next[j + 1]! ^= mul(g[j]!, EXP[i]!);
    }
    g = next;
  }
  generators.set(n, g);
  return g;
}

/** n error-correction codewords for a block of data codewords. */
function ecc(data: number[], n: number): number[] {
  const g = generator(n);
  const rem = new Array<number>(n).fill(0);
  for (const d of data) {
    const factor = d ^ rem.shift()!;
    rem.push(0);
    for (let j = 0; j < n; j++) rem[j]! ^= mul(g[j + 1]!, factor);
  }
  return rem;
}

/* ------------------------------------------------------------ data */

const encoder = new TextEncoder();

/** Mode (byte), count, the bytes, the terminator and padding, as data codewords. */
function dataStream(bytes: Uint8Array, version: number, level: QrLevel): number[] {
  const capacity = dataCodewords(version, level) * 8;
  const bits: number[] = [];
  const push = (v: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1);
  };
  push(4, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((acc, b) => (acc << 1) | b, 0));
  return out;
}

/** The data split into blocks (the short ones first), each with its EC codewords, interleaved as the symbol wants. */
function interleave(data: number[], version: number, level: QrLevel): number[] {
  const blocks = BLOCKS[level][version]!;
  const ecLen = EC_PER_BLOCK[level][version]!;
  const total = Math.floor(rawModules(version) / 8);
  const shortBlocks = blocks - (total % blocks);
  const shortData = Math.floor(total / blocks) - ecLen;
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let at = 0;
  for (let b = 0; b < blocks; b++) {
    const len = shortData + (b < shortBlocks ? 0 : 1);
    const block = data.slice(at, at + len);
    at += len;
    dataBlocks.push(block);
    ecBlocks.push(ecc(block, ecLen));
  }
  const out: number[] = [];
  for (let i = 0; i <= shortData; i++) for (const b of dataBlocks) if (i < b.length) out.push(b[i]!);
  for (let i = 0; i < ecLen; i++) for (const e of ecBlocks) out.push(e[i]!);
  return out;
}

/* ------------------------------------------------------------ the symbol */

/** The function patterns: finders, separators, timing, alignment, the dark module, version info, room for the format. */
function base(version: number, size: number): { grid: QrMatrix; fn: QrMatrix } {
  const grid: QrMatrix = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fn: QrMatrix = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    grid[y]![x] = dark;
    fn[y]![x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, d !== 2 && d <= 3);
      }
  }
  const pos = alignmentPositions(version);
  const last = pos.length - 1;
  pos.forEach((cx, i) =>
    pos.forEach((cy, j) => {
      // Not the three that would sit on the finders.
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  // Room for the format info (drawFormat fills it) and the dark module. (8,6) and (6,8) are the timing patterns'.
  for (let i = 0; i < 9; i++) {
    if (i === 6) continue;
    set(8, i, false);
    set(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    set(size - 1 - i, 8, false);
    set(8, size - 1 - i, false);
  }
  set(8, size - 8, true);
  if (version >= 7) {
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }
  return { grid, fn };
}

/** The 18 version-information bits (versions 7 and up): the version and its BCH(18,6) remainder. v7 is 0x07C94. */
export function versionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

/** The 15 format-information bits: the level and mask, BCH(15,5)-coded and masked with 0x5412. M with mask 0 is 0x5412. */
export function formatBits(level: QrLevel, mask: number): number {
  const data = (FORMAT_BITS[level] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

/** The codewords into the symbol, two columns at a time, up then down, skipping function modules. */
function place(grid: QrMatrix, fn: QrMatrix, cw: number[], size: number) {
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (fn[y]![x] || i >= cw.length * 8) continue;
        grid[y]![x] = ((cw[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
    }
  }
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function applyMask(grid: QrMatrix, fn: QrMatrix, mask: number, size: number) {
  const m = MASKS[mask]!;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y]![x] && m(x, y)) grid[y]![x] = !grid[y]![x];
}

/** The format info, twice. */
function drawFormat(grid: QrMatrix, size: number, level: QrLevel, mask: number) {
  const bits = formatBits(level, mask);
  const bit = (i: number) => ((bits >>> i) & 1) === 1;
  const set = (x: number, y: number, v: boolean) => (grid[y]![x] = v);
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
  set(8, size - 8, true);
}

const count = (s: string, needle: string) => {
  let n = 0;
  for (let at = s.indexOf(needle); at >= 0; at = s.indexOf(needle, at + 1)) n++;
  return n;
};

/** The spec's penalty: long runs, 2×2 blocks, finder look-alikes, and an unbalanced dark share. Lower scans better. */
function penalty(grid: QrMatrix, size: number): number {
  let score = 0;
  const line = (get: (i: number) => boolean) => {
    let run = 0;
    let prev: boolean | undefined;
    let s = "";
    for (let i = 0; i < size; i++) {
      const v = get(i);
      s += v ? "1" : "0";
      if (v === prev) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score++;
      } else {
        prev = v;
        run = 1;
      }
    }
    score += 40 * (count(s, "10111010000") + count(s, "00001011101"));
  };
  for (let y = 0; y < size; y++) line((x) => grid[y]![x]!);
  for (let x = 0; x < size; x++) line((y) => grid[y]![x]!);
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const v = grid[y]![x];
      if (v === grid[y]![x + 1] && v === grid[y + 1]![x] && v === grid[y + 1]![x + 1]) score += 3;
    }
  }
  let dark = 0;
  for (const row of grid) for (const v of row) if (v) dark++;
  const total = size * size;
  score += Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

/* ------------------------------------------------------------ encode */

/** The text as a QR code, with the version, level and mask it came out at. Throws a RangeError when it doesn't fit. */
export function qrEncode(text: string | Uint8Array, options: QrOptions = {}): QrCode {
  const bytes = typeof text === "string" ? encoder.encode(text) : text;
  let level: QrLevel = options.level ?? "M";
  if (!LEVELS.includes(level)) throw new RangeError(`A QR error-correction level is L, M, Q or H, not ${String(level)}.`);
  const minVersion = options.minVersion ?? 1;
  const maxVersion = options.maxVersion ?? 40;
  checkVersion(minVersion);
  checkVersion(maxVersion);
  if (options.mask !== undefined && !(Number.isInteger(options.mask) && options.mask >= 0 && options.mask <= 7)) throw new RangeError(`A QR mask is 0 to 7, not ${options.mask}.`);

  let version = minVersion;
  while (version <= maxVersion && qrCapacity(version, level) < bytes.length) version++;
  if (version > maxVersion) {
    throw new RangeError(`Too long for a QR code: ${bytes.length} bytes, and version ${maxVersion} at level ${level} holds ${qrCapacity(maxVersion, level)}.`);
  }
  if (options.boostLevel) for (const up of LEVELS.slice(LEVELS.indexOf(level) + 1)) if (qrCapacity(version, up) >= bytes.length) level = up;

  const cw = interleave(dataStream(bytes, version, level), version, level);
  const size = 17 + 4 * version;
  const { grid, fn } = base(version, size);
  place(grid, fn, cw, size);
  let best: QrMatrix = grid;
  let bestMask = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    if (options.mask !== undefined && mask !== options.mask) continue;
    const g = grid.map((row) => row.slice());
    applyMask(g, fn, mask, size);
    drawFormat(g, size, level, mask);
    const s = penalty(g, size);
    if (s < bestScore) {
      bestScore = s;
      best = g;
      bestMask = mask;
    }
  }
  return { version, level, mask: bestMask, size, matrix: best };
}

/** The QR code for `text`: a square grid, true for dark, without the quiet zone (draw four light modules around it). */
export function qrMatrix(text: string | Uint8Array, options: QrOptions = {}): QrMatrix {
  return qrEncode(text, options).matrix;
}

/* ------------------------------------------------------------ drawing */

export interface QrDrawOptions extends QrOptions {
  /** Light modules around the code, per side. The spec asks for 4; phones read 2 on a plain background. Default 4. */
  quietZone?: number;
  /** The dark modules' colour. Default #000. */
  dark?: string;
  /** The background, quiet zone included. null leaves it transparent. Default #fff. */
  light?: string | null;
}

export interface QrSvgOptions extends QrDrawOptions {
  /** The SVG's width and height attributes (a number is pixels, a string any CSS length). Default none: it fills its box. */
  size?: number | string;
  /** Its aria-label. Default "QR code for <text>". */
  label?: string;
  /** A class attribute. */
  className?: string;
}

const matrixOf = (input: string | Uint8Array | QrMatrix, o: QrOptions): QrMatrix =>
  Array.isArray(input) ? input : qrMatrix(input, o);

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const quietOf = (q: number | undefined) => {
  const n = q ?? 4;
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`A quiet zone is a whole number of modules, not ${n}.`);
  return n;
};

/** An SVG path of the dark modules, each run of them in a row one rectangle, offset by the quiet zone (in modules). */
export function qrSvgPath(matrix: QrMatrix, quietZone = 4): string {
  let d = "";
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let end = x;
      while (end + 1 < row.length && row[end + 1]) end++;
      d += `M${x + quietZone} ${y + quietZone}h${end - x + 1}v1h-${end - x + 1}z`;
      x = end;
    }
  });
  return d;
}

/**
 * A QR code as an SVG string, in modules (viewBox), crisp at any size. `input` is the text, or a matrix already
 * made. The text never reaches the markup unescaped.
 */
export function qrSvg(input: string | Uint8Array | QrMatrix, options: QrSvgOptions = {}): string {
  const m = matrixOf(input, options);
  const q = quietOf(options.quietZone);
  const n = m.length + q * 2;
  const label = options.label ?? (typeof input === "string" ? `QR code for ${input}` : "QR code");
  const size = options.size === undefined ? "" : ` width="${attr(String(options.size))}" height="${attr(String(options.size))}"`;
  const cls = options.className ? ` class="${attr(options.className)}"` : "";
  const light = options.light === undefined ? "#fff" : options.light;
  const bg = light === null ? "" : `<rect width="${n}" height="${n}" fill="${attr(light)}"/>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg"${cls}${size} viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="${attr(label)}">` +
    `${bg}<path d="${qrSvgPath(m, q)}" fill="${attr(options.dark ?? "#000")}"/></svg>`
  );
}

/** The SVG as a data: URL, for an `<img src>` or a CSS background. No canvas needed, so it works in Node too. */
export function qrSvgDataUrl(input: string | Uint8Array | QrMatrix, options: QrSvgOptions = {}): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(input, options))}`;
}

/** The part of a CanvasRenderingContext2D drawQr uses. A real one fits. */
export interface QrCanvasContext {
  fillStyle: unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect?(x: number, y: number, w: number, h: number): void;
}

/** The part of an HTMLCanvasElement (or OffscreenCanvas-like object) qrPngDataUrl uses. */
export interface QrCanvas {
  width: number;
  height: number;
  getContext(kind: "2d"): QrCanvasContext | null;
  toDataURL(type?: string): string;
}

export interface QrCanvasOptions extends QrDrawOptions {
  /** Pixels per module, whole so the edges stay sharp. Default 8. */
  scale?: number;
  /** Where the code's top-left corner (quiet zone included) goes. Default 0, 0. */
  x?: number;
  y?: number;
}

/** Draws a QR code on a 2D canvas context; returns its side in pixels, quiet zone included. */
export function drawQr(ctx: QrCanvasContext, input: string | Uint8Array | QrMatrix, options: QrCanvasOptions = {}): number {
  const m = matrixOf(input, options);
  const q = quietOf(options.quietZone);
  const scale = Math.max(1, Math.floor(options.scale ?? 8));
  const ox = options.x ?? 0;
  const oy = options.y ?? 0;
  const side = (m.length + q * 2) * scale;
  const light = options.light === undefined ? "#fff" : options.light;
  if (light === null) ctx.clearRect?.(ox, oy, side, side);
  else {
    ctx.fillStyle = light;
    ctx.fillRect(ox, oy, side, side);
  }
  ctx.fillStyle = options.dark ?? "#000";
  m.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let end = x;
      while (end + 1 < row.length && row[end + 1]) end++;
      ctx.fillRect(ox + (x + q) * scale, oy + (y + q) * scale, (end - x + 1) * scale, scale);
      x = end;
    }
  });
  return side;
}

/**
 * A QR code as a PNG data: URL, drawn on the canvas you hand in (`document.createElement("canvas")` in a browser;
 * in Node, any canvas package's). The canvas is resized to fit.
 */
export function qrPngDataUrl(input: string | Uint8Array | QrMatrix, canvas: QrCanvas, options: QrCanvasOptions = {}): string {
  const m = matrixOf(input, options);
  const side = (m.length + quietOf(options.quietZone) * 2) * Math.max(1, Math.floor(options.scale ?? 8));
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The canvas gave no 2D context.");
  drawQr(ctx, m, { ...options, x: 0, y: 0 });
  return canvas.toDataURL("image/png");
}

/**
 * A QR code as text for a terminal: two rows of modules per line in half blocks (▀ ▄ █), dark as the terminal's
 * background colour. `invert` for a terminal with a light background. Default quiet zone 2.
 */
export function qrTerminal(input: string | Uint8Array | QrMatrix, options: QrOptions & { quietZone?: number; invert?: boolean } = {}): string {
  const m = matrixOf(input, options);
  const q = quietOf(options.quietZone ?? 2);
  const n = m.length + q * 2;
  // Printed blocks are the light modules on a dark terminal, so the code reads dark-on-light.
  const lit = (x: number, y: number) => {
    const xi = x - q;
    const yi = y - q;
    const dark = yi >= 0 && yi < m.length && xi >= 0 && xi < m.length ? m[yi]![xi]! : false;
    return options.invert ? dark : !dark;
  };
  const lines: string[] = [];
  for (let y = 0; y < n; y += 2) {
    let s = "";
    for (let x = 0; x < n; x++) {
      const top = lit(x, y);
      const bottom = y + 1 < n ? lit(x, y + 1) : false;
      s += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ";
    }
    lines.push(s);
  }
  return lines.join("\n");
}
