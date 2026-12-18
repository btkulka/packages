// dist/qr.global.js: the CommonJS build of src/qr.ts (which imports nothing) wrapped as a plain script that sets a
// `QR` global, for a page with no bundler and no modules (toejam's app concatenates its scripts into one page).
// It also works under require(): `module.exports` is set when there is a module.
import { readFileSync, writeFileSync } from "node:fs";

const cjs = readFileSync("dist/cjs/qr.js", "utf8").replace(/^\/\/# sourceMappingURL=.*$/m, "");
if (/\brequire\(/.test(cjs)) throw new Error("src/qr.ts must not import anything: the global build can't resolve it.");
const out = `/* @btkulka/qr: a dependency-free QR encoder, as a plain script. Sets globalThis.QR. Built from packages/qr/src/qr.ts. */
var QR = (function () {
  var exports = {};
  var module = { exports: exports };
${cjs}
  return module.exports;
})();
if (typeof module !== "undefined" && module.exports) module.exports = QR;
`;
writeFileSync("dist/qr.global.js", out);
