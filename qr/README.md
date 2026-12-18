# @btkulka/qr

A QR code encoder with no dependencies, and the drawings Ben's apps need from it. Any text goes in byte mode as UTF-8. It handles versions 1 to 40 and error correction L, M, Q or H, and picks the mask of the eight that scores best. It is browser-safe (no `node:*` imports, no DOM types), and it is also built as a plain script that sets a `QR` global, for a page without a bundler.

```json
"dependencies": { "@btkulka/qr": "file:../packages/qr" }
```

```ts
import { qrSvg, qrMatrix } from "@btkulka/qr";

el.innerHTML = qrSvg("http://100.64.0.1:4791/?k=…", { size: 200 });   // black on white, 4-module quiet zone
const grid = qrMatrix(text, { level: "M" });                         // boolean[][], true = dark, no quiet zone
```

## API

```ts
type QrLevel = "L" | "M" | "Q" | "H";
type QrMatrix = boolean[][];                       // matrix[y][x], no quiet zone
interface QrOptions { level?: QrLevel /* M */; minVersion?: number /* 1 */; maxVersion?: number /* 40 */; mask?: number; boostLevel?: boolean }

qrEncode(text: string | Uint8Array, o?: QrOptions): { version; level; mask; size; matrix }
qrMatrix(text: string | Uint8Array, o?: QrOptions): QrMatrix
qrCapacity(version: number, level?: QrLevel): number          // bytes that fit: v1-M 14, v40-L 2953

qrSvg(textOrMatrix, o?: QrOptions & { quietZone?: 4; dark?: "#000"; light?: "#fff" | null; size?; label?; className? }): string
qrSvgPath(matrix, quietZone?: number): string                 // the dark modules as one path, runs merged
qrSvgDataUrl(textOrMatrix, o?): string                        // data:image/svg+xml, works in Node too
drawQr(ctx: { fillStyle; fillRect }, textOrMatrix, o?: { scale?: 8; x?; y?; quietZone?; dark?; light? }): number   // side in px
qrPngDataUrl(textOrMatrix, canvas: { width; height; getContext("2d"); toDataURL }, o?): string
qrTerminal(textOrMatrix, o?: { quietZone?: 2; invert?: boolean }): string                                      // half blocks

// the spec's pieces, exported for tests
dataCodewords(version, level), alignmentPositions(version), formatBits(level, mask), versionBits(version)
```

- `qrEncode` picks the smallest version from `minVersion` up that fits, and throws a `RangeError` when even `maxVersion` doesn't. `boostLevel` raises the error correction as far as that version allows.
- The text in `qrSvg`'s `aria-label` is escaped (toejam's copy wasn't).
- `light: null` leaves the background transparent. Phones read a code best dark on light, with its quiet zone, in either theme.
- `qrPngDataUrl` draws on the canvas you hand in, which is `document.createElement("canvas")` in a browser. The package never makes one.

## A page without modules (toejam)

`dist/qr.global.js` (also `@btkulka/qr/global`) is `src/qr.ts`'s CommonJS build wrapped as a plain script: `var QR = …`, with `module.exports` set too when there is a `module`. toejam's front end is classic scripts concatenated into one page by `app/assemble.mjs`, so it can't `import` the ESM build. It can concatenate this file in place of `app/src/qr.js`. `QR.qrSvg(addr, { dark: "#0b0a09", light: "#f4efe3", label: … })` replaces its `QR.qrSvg(addr)`. Its server stays dependency-free: the file is read from `../packages/qr/dist/`, not installed.

## Tests

`npm test`: 15 tests on `node:test`, using jsQR as a dev dependency only.

- Every version 1 to 40 at every level is filled to capacity and decoded with jsQR, byte for byte. The one exception is v23-L: jsQR 1.4's own table puts v23's fourth alignment pattern at 74 instead of 78.
- Each of the eight masks decodes.
- The spec's capacities and alignment positions are checked, plus the format and version information vectors.
- Benhäus's hand-written block table for versions 1 to 10 is checked too.
- The SVG, canvas and terminal output are checked, and the global build is run in a VM.

On 2026-12-17 the output matched both copies it replaces, module for module. That covered Benhäus's `qrModules` (L and M) and toejam's `qrMatrix` (L, versions 1 to 5) over 34 phone-address lengths.
