// Builds the ai-usage skill: bundles cli/usage.ts (with the package's src) into one Node 18+ file,
// skill/ai-usage/scripts/usage.mjs, checks the folder against FM's Skill Store rules (gt-api
// _shared/skills/bundle.ts: name, description, XML-like tags, file count and sizes), and zips it as
// ai-usage/… to the path given (default: Downloads/ai-usage-skill.zip).
//
//   node cli/build-skill.mjs [out.zip]

import { build } from "esbuild";
import { deflateRawSync } from "node:zlib";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
const skill = join(pkg, "skill", "ai-usage");
const out = process.argv[2] ?? join(homedir(), "Downloads", "ai-usage-skill.zip");

await build({
  entryPoints: [join(pkg, "cli", "usage.ts")],
  outfile: join(skill, "scripts", "usage.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node18",
  legalComments: "none",
  banner: { js: "// ai-usage: AI usage by project, as shares of each account plan. Built from @btkulka/ai-usage; run with node." },
});

/* ---------------------------------------------------------------- the store's checks */

const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(relative(skill, p).replace(/\\/g, "/"));
  }
};
walk(skill);
files.sort();

const problems = [];
const md = readFileSync(join(skill, "SKILL.md"), "utf8");
const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
if (!fm) problems.push("SKILL.md has no frontmatter.");
const field = (k) => {
  const m = new RegExp(`^${k}:\\s*(.*)$`, "m").exec(fm?.[1] ?? "");
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : "";
};
const name = field("name");
const description = field("description");
if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name.length > 64) problems.push(`Bad name "${name}".`);
if (!description) problems.push("No description.");
const notes = [];
if ([...description].length > 1024) problems.push(`Description is ${[...description].length} characters (max 1024).`);
const tag = /<\/?[A-Za-z][\w.:-]*(?:\s[^<>]*)?\/?>/.exec(description);
if (tag) problems.push(`Description has an XML-like tag: ${tag[0]}`);
notes.push("At upload, pick works in: Claude Code only (it reads files on the computer it runs on).");
for (const w of ["anthropic", "claude"]) if (name.includes(w)) notes.push(`name has "${w}": the store marks it Claude Code only (claude.ai's upload rejects it), which it is anyway.`);
if (files.length > 200) problems.push("More than 200 files.");
const sizes = files.map((f) => statSync(join(skill, f)).size);
const unzipped = sizes.reduce((a, b) => a + b, 0);
if (unzipped > 25 * 1024 * 1024) problems.push("Unzips to more than 25 MB.");
files.forEach((f, i) => {
  if (sizes[i] > 256 * 1024) notes.push(`${f} is ${Math.round(sizes[i] / 1024)} KB: listed, but not kept inline by the store (limit 256 KB).`);
  if (f.length > 240) problems.push(`${f}: path over 240 characters.`);
});
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}

/* ---------------------------------------------------------------- the zip */

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const locals = [];
const centrals = [];
let offset = 0;
for (const f of files) {
  const data = readFileSync(join(skill, f));
  const packed = deflateRawSync(data, { level: 9 });
  const nameBuf = Buffer.from(`ai-usage/${f}`, "utf8");
  const crc = crc32(data);
  // DOS time 2000-01-01 00:00, so the same content zips to the same bytes.
  const time = 0;
  const date = ((2000 - 1980) << 9) | (1 << 5) | 1;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(time, 10);
  local.writeUInt16LE(date, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  locals.push(local, nameBuf, packed);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(time, 12);
  central.writeUInt16LE(date, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(offset, 42);
  centrals.push(central, nameBuf);
  offset += local.length + nameBuf.length + packed.length;
}
const dir = Buffer.concat(centrals);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(dir.length, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...locals, dir, end]);
if (zip.length > 10 * 1024 * 1024) {
  console.error("The zip is over 10 MB.");
  process.exit(1);
}
writeFileSync(out, zip);
console.log(`${out}: ${files.length} files, ${Math.round(zip.length / 1024)} KB zipped, ${Math.round(unzipped / 1024)} KB unzipped. name=${name}, description ${[...description].length} chars.`);
for (const n of notes) console.log(`note: ${n}`);
