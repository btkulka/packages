// The renderer-free entry points must never load three.js (or anything else): Tome's worker and both apps' tests
// import them where three isn't wanted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL(".", import.meta.url));
const PURE = ["core", "paths", "place", "audio"];

for (const dir of PURE) {
  test(`${dir} imports nothing outside the engine`, () => {
    for (const f of readdirSync(join(dist, dir)).filter((n) => n.endsWith(".js") && !n.includes(".test."))) {
      const src = readFileSync(join(dist, dir, f), "utf8");
      for (const m of src.matchAll(/from\s+["']([^"']+)["']/g)) {
        assert.ok(m[1]!.startsWith("."), `${dir}/${f} imports ${m[1]}`);
      }
    }
  });
}
