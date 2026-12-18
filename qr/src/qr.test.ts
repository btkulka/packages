import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import jsQRModule from "jsqr";
import {
  alignmentPositions,
  dataCodewords,
  drawQr,
  formatBits,
  qrCapacity,
  qrEncode,
  qrMatrix,
  qrPngDataUrl,
  qrSvg,
  qrSvgDataUrl,
  qrSvgPath,
  qrTerminal,
  versionBits,
  type QrCanvasContext,
  type QrLevel,
  type QrMatrix,
} from "./index.js";

// jsQR (a dev dependency only) reads every code back, the way a phone's camera would.
type JsQr = typeof jsQRModule.default;
const jsQR: JsQr = jsQRModule.default ?? (jsQRModule as unknown as JsQr);

/** The matrix as RGBA pixels, `scale` per module, with a 4-module quiet zone, then decoded. */
function decode(m: QrMatrix, scale = 3) {
  const n = (m.length + 8) * scale;
  const px = new Uint8ClampedArray(n * n * 4).fill(255);
  m.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) {
          const i = (((y + 4) * scale + dy) * n + (x + 4) * scale + dx) * 4;
          px[i] = px[i + 1] = px[i + 2] = 0;
        }
    }),
  );
  return jsQR(px, n, n, { inversionAttempts: "dontInvert" });
}

const LEVELS: QrLevel[] = ["L", "M", "Q", "H"];

test("byte capacities match the spec's table", () => {
  const known: [number, QrLevel, number][] = [
    [1, "L", 17], [1, "M", 14], [1, "Q", 11], [1, "H", 7],
    [2, "L", 32], [5, "Q", 60], [10, "L", 271], [10, "M", 213], [10, "Q", 151], [10, "H", 119],
    [20, "M", 666], [27, "L", 1465],
    [40, "L", 2953], [40, "M", 2331], [40, "Q", 1663], [40, "H", 1273],
  ];
  for (const [v, level, bytes] of known) assert.equal(qrCapacity(v, level), bytes, `v${v}-${level}`);
});

test("data codewords for versions 1–10 at L and M match Benhäus's hand-written block table", () => {
  // [ec per block, blocks in group 1, data each, blocks in group 2, data each], from benhaus/src/renderer/src/qr.ts.
  const L = [[7, 1, 19, 0, 0], [10, 1, 34, 0, 0], [15, 1, 55, 0, 0], [20, 1, 80, 0, 0], [26, 1, 108, 0, 0], [18, 2, 68, 0, 0], [20, 2, 78, 0, 0], [24, 2, 97, 0, 0], [30, 2, 116, 0, 0], [18, 2, 68, 2, 69]];
  const M = [[10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0], [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]];
  for (const [level, rows] of [["L", L], ["M", M]] as const)
    rows.forEach(([, g1, d1, g2, d2], i) => assert.equal(dataCodewords(i + 1, level), g1! * d1! + g2! * d2!, `v${i + 1}-${level}`));
});

test("format and version information bits match the spec's vectors", () => {
  assert.equal(formatBits("L", 0), 0x77c4);
  assert.equal(formatBits("M", 0), 0x5412);
  assert.equal(formatBits("Q", 0), 0x355f);
  assert.equal(formatBits("H", 0), 0x1689);
  assert.equal(versionBits(7), 0x07c94);
  assert.equal(versionBits(8), 0x085bc);
  assert.equal(versionBits(40), 0x28c69);
});

test("alignment pattern positions match the spec's table", () => {
  assert.deepEqual(alignmentPositions(1), []);
  assert.deepEqual(alignmentPositions(2), [6, 18]);
  assert.deepEqual(alignmentPositions(7), [6, 22, 38]);
  assert.deepEqual(alignmentPositions(10), [6, 28, 50]);
  assert.deepEqual(alignmentPositions(23), [6, 30, 54, 78, 102]);
  assert.deepEqual(alignmentPositions(32), [6, 34, 60, 86, 112, 138]);
  assert.deepEqual(alignmentPositions(36), [6, 24, 50, 76, 102, 128, 154]);
  assert.deepEqual(alignmentPositions(40), [6, 30, 58, 86, 114, 142, 170]);
});

// jsQR 1.4's own table puts version 23's fourth alignment pattern at 74 (the spec, and every other version's step,
// say 78), so at level L, with the least error correction to cover its misreading, it can't read a correct v23 code.
const JSQR_TABLE_BUG = new Set(["23-L"]);

test("every version 1–40 at every level, filled to capacity, reads back byte for byte", () => {
  for (let v = 1; v <= 40; v++) {
    for (const level of LEVELS) {
      if (JSQR_TABLE_BUG.has(`${v}-${level}`)) continue;
      const len = qrCapacity(v, level);
      const bytes = new Uint8Array(len).map((_, i) => 32 + ((i * 7 + v) % 95));
      const code = qrEncode(bytes, { level, minVersion: v });
      assert.equal(code.version, v);
      assert.equal(code.size, 17 + 4 * v);
      const read = decode(code.matrix, v > 20 ? 2 : 3);
      assert.ok(read, `v${v}-${level} didn't decode`);
      assert.deepEqual(read.binaryData, [...bytes], `v${v}-${level}`);
      assert.equal(read.version, v);
    }
  }
});

test("each of the eight masks reads back", () => {
  for (let mask = 0; mask < 8; mask++) {
    const code = qrEncode("https://example.test/remote?key=abc123", { mask, level: "Q" });
    assert.equal(code.mask, mask);
    assert.equal(decode(code.matrix)?.data, "https://example.test/remote?key=abc123");
  }
});

test("UTF-8 text, the smallest version that fits, and too long throws", () => {
  const text = "Benhäus → phone 📱";
  const code = qrEncode(text);
  assert.equal(code.level, "M");
  assert.equal(code.version, 2); // 22 bytes of UTF-8: over v1-M's 14
  assert.equal(decode(code.matrix)?.data, text);
  assert.equal(qrMatrix("").length, 21);
  assert.throws(() => qrEncode("x".repeat(2954), { level: "L" }), RangeError);
  assert.throws(() => qrEncode("x".repeat(30), { maxVersion: 1 }), /Too long/);
  assert.throws(() => qrEncode("x", { level: "X" as QrLevel }), RangeError);
  assert.throws(() => qrEncode("x", { mask: 8 }), RangeError);
});

test("boostLevel raises the error correction while the version stays", () => {
  const plain = qrEncode("hello");
  const boosted = qrEncode("hello", { boostLevel: true });
  assert.equal(plain.version, 1);
  assert.equal(boosted.version, 1);
  assert.equal(boosted.level, "H");
  assert.equal(decode(boosted.matrix)?.data, "hello");
});

test("the same text gives the same matrix every time", () => {
  assert.deepEqual(qrMatrix("http://100.64.0.1:4791/?k=x"), qrMatrix("http://100.64.0.1:4791/?k=x"));
});

test("qrSvg: viewBox with the quiet zone, colours, a size, the text escaped in the label", () => {
  const m = qrMatrix("a");
  const svg = qrSvg('a"<b>&', { dark: "#0b0a09", light: "#f4efe3", size: 200, className: "qr" });
  assert.match(svg, /viewBox="0 0 29 29"/);
  assert.match(svg, /width="200" height="200"/);
  assert.match(svg, /class="qr"/);
  assert.match(svg, /fill="#f4efe3"/);
  assert.match(svg, /fill="#0b0a09"/);
  assert.match(svg, /aria-label="QR code for a&quot;&lt;b&gt;&amp;"/);
  assert.ok(!svg.includes('a"<b>'));
  assert.match(qrSvg(m, { quietZone: 0, light: null }), /^<svg[^>]*viewBox="0 0 21 21"[^>]*><path /);
  assert.throws(() => qrSvg(m, { quietZone: -1 }), RangeError);
});

test("qrSvgPath: one rectangle per run of dark modules, covering exactly the dark ones", () => {
  const m: QrMatrix = [
    [true, true, false],
    [false, true, false],
    [true, false, true],
  ];
  assert.equal(qrSvgPath(m, 1), "M1 1h2v1h-2zM2 2h1v1h-1zM1 3h1v1h-1zM3 3h1v1h-1z");
});

test("qrSvgDataUrl is the SVG, URL-encoded", () => {
  const url = qrSvgDataUrl("hi");
  assert.ok(url.startsWith("data:image/svg+xml;charset=utf-8,%3Csvg"));
  assert.equal(decodeURIComponent(url.slice(url.indexOf(",") + 1)), qrSvg("hi"));
});

/** A context that paints into a pixel grid, so what drawQr drew can be read back. */
function fakeCanvas() {
  const pixels = new Map<string, string>();
  const ctx: QrCanvasContext & { calls: number } = {
    fillStyle: "",
    calls: 0,
    fillRect(x, y, w, h) {
      this.calls++;
      for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) pixels.set(`${xx},${yy}`, String(this.fillStyle));
    },
  };
  return {
    ctx,
    canvas: {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toDataURL: (type?: string) => `data:${type};fake`,
    },
    pixel: (x: number, y: number) => pixels.get(`${x},${y}`),
  };
}

test("drawQr and qrPngDataUrl: whole pixels per module, the quiet zone light, runs drawn as one rectangle", () => {
  const f = fakeCanvas();
  const m = qrMatrix("canvas");
  const url = qrPngDataUrl(m, f.canvas, { scale: 2, quietZone: 2, dark: "D", light: "L" });
  assert.equal(url, "data:image/png;fake");
  assert.equal(f.canvas.width, (21 + 4) * 2);
  assert.equal(f.canvas.height, (21 + 4) * 2);
  for (let y = 0; y < 21; y++)
    for (let x = 0; x < 21; x++) assert.equal(f.pixel((x + 2) * 2 + 1, (y + 2) * 2 + 1), m[y]![x] ? "D" : "L");
  assert.equal(f.pixel(0, 0), "L");
  const dark = m.flat().filter(Boolean).length;
  assert.ok(f.ctx.calls < dark, "runs are merged");
  assert.equal(drawQr(fakeCanvas().ctx, m, { scale: 3 }), (21 + 8) * 3);
});

test("qrTerminal: half blocks, two rows a line, the quiet zone lit", () => {
  const text = qrTerminal("t");
  const lines = text.split("\n");
  assert.equal(lines.length, Math.ceil((21 + 4) / 2));
  assert.ok(lines.every((l) => [...l].length === 25));
  assert.equal(lines[0], "█".repeat(25));
  assert.match(lines[1]!, /^██[▀▄ ]/);
  assert.notEqual(qrTerminal("t", { invert: true }), text);
});

test("dist/qr.global.js sets a QR global for a plain <script>, and makes the same codes", () => {
  const source = readFileSync(join(process.cwd(), "dist", "qr.global.js"), "utf8");
  const sandbox: Record<string, unknown> = { TextEncoder };
  runInNewContext(`${source}\nthis.QR = QR;`, sandbox);
  const QR = sandbox.QR as { qrMatrix: typeof qrMatrix; qrSvg: typeof qrSvg };
  assert.equal(typeof QR.qrSvg, "function");
  assert.deepEqual(JSON.parse(JSON.stringify(QR.qrMatrix("global"))), qrMatrix("global"));
});
