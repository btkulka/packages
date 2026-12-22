// Before tsc: the runtime bundled as a plain script (window.BenhausPlugin) and plugin.css, as strings in
// src/generated.ts for page.ts to inline into a hand-written plug-in page.
import { readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const out = await build({
  entryPoints: ["src/runtime.ts"],
  bundle: true,
  format: "iife",
  globalName: "BenhausPlugin",
  platform: "browser",
  target: ["chrome110", "firefox115", "safari16"],
  minify: true,
  legalComments: "none",
  write: false,
  logLevel: "warning",
});
const s = (v) => JSON.stringify(v);
writeFileSync(
  "src/generated.ts",
  [
    "// Made by scripts/inline.mjs from runtime.ts and plugin.css: don't edit.",
    `export const PLUGIN_SCRIPT = ${s(out.outputFiles[0].text.trim())};`,
    `export const PLUGIN_CSS = ${s(readFileSync("src/plugin.css", "utf8"))};`,
    "",
  ].join("\n"),
);
