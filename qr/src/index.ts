// @btkulka/qr: a QR encoder with no dependencies (byte mode, versions 1–40, levels L/M/Q/H) and its drawings:
// SVG, an SVG data: URL, a canvas, a PNG data: URL, terminal text. Browser-safe: no node:* imports, no DOM types.
// Everything lives in qr.ts, which imports nothing, so scripts/global.mjs can make the plain-script build from it.

export * from "./qr.js";
