#!/usr/bin/env node
// ui-kit-icons: builds an app's src/icons.gen.ts, only the icons it lists, as plain SVG markup out of the
// Iconify sets the app installs (@iconify-json/lucide, @iconify-json/tabler…), so the page carries a few KB of
// icons instead of a whole library.
//
//   ui-kit-icons                       reads icons.config.mjs (or .json) in this folder
//   ui-kit-icons path/to/config.mjs
//   ui-kit-icons --map UI_ICONS plus x search   one map of Lucide icons, no config file
//   ui-kit-icons --check               fails (exit 1) when the file on disk isn't what the config makes
//
// The sets are looked up from the app's folder (the config's), never this package's: the app picks them.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildIconsModule, setsUsed } from "../dist/esm/icons-gen.js";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  args.splice(i, 1);
  return true;
};
const option = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};

if (flag("--help") || flag("-h")) {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
  process.exit(0);
}

const check = flag("--check");
const out = option("--out");
const mapName = option("--map");

async function loadConfig() {
  if (mapName) return { dir: process.cwd(), config: { out: out ?? "src/icons.gen.ts", maps: { [mapName]: args.slice() } } };
  const given = args[0];
  const candidates = given ? [resolve(given)] : ["icons.config.mjs", "icons.config.js", "icons.config.json"].map((f) => resolve(f));
  const file = candidates.find((f) => existsSync(f));
  if (!file) throw new Error(given ? `No config at ${given}` : "No icons.config.mjs or icons.config.json here (or pass one, or --map NAME icon…)");
  const config = file.endsWith(".json") ? JSON.parse(readFileSync(file, "utf8")) : (await import(pathToFileURL(file).href)).default;
  if (!config || typeof config !== "object") throw new Error(`${file} has no default export`);
  if (out) config.out = out;
  return { dir: dirname(file), config };
}

try {
  const { dir, config } = await loadConfig();
  const require = createRequire(resolve(dir, "package.json"));
  const sets = {};
  for (const name of setsUsed(config)) {
    try {
      sets[name] = require(`@iconify-json/${name}/icons.json`);
    } catch {
      throw new Error(`Install the icon set in the app first: npm install -D @iconify-json/${name}`);
    }
  }
  const { text, counts } = buildIconsModule(config, sets);
  const target = resolve(dir, config.out ?? "src/icons.gen.ts");
  const shown = relative(process.cwd(), target) || target;
  if (check) {
    const now = existsSync(target) ? readFileSync(target, "utf8") : "";
    if (now.replace(/\r\n/g, "\n") !== text) {
      console.error(`${shown} is out of date: run ui-kit-icons`);
      process.exit(1);
    }
    console.log(`${shown} is up to date`);
  } else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
    const what = Object.entries(counts).map(([k, n]) => `${n} in ${k}`).join(", ");
    console.log(`${shown}: ${what}, ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`);
  }
} catch (e) {
  console.error(`ui-kit-icons: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
