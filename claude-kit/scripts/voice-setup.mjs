#!/usr/bin/env node
// Sets up claude-kit's local voice (@btkulka/claude-kit/voice): whisper.cpp
// and a model, in the voice folder (CLAUDE_KIT_VOICE_DIR, else
// %LOCALAPPDATA%\claude-kit\voice, else ~/.claude-kit/voice).
//
//   node scripts/voice-setup.mjs              the CUDA build with an NVIDIA card (large-v3-turbo), else the CPU one (small.en)
//   node scripts/voice-setup.mjs --cpu        the CPU build, whatever the card
//   node scripts/voice-setup.mjs --model base.en   another model (tiny, base, small, medium, large-v3-turbo-q5_0…, see
//                                             https://huggingface.co/ggerganov/whisper.cpp/tree/main)
//   node scripts/voice-setup.mjs --models-only     just a model (a Mac: brew install whisper-cpp puts the programs on the PATH)
//
// Windows downloads a release from github.com/ggml-org/whisper.cpp; other
// systems only get the model. Run it again to update: what's there is replaced.

import { spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const dir =
  process.env.CLAUDE_KIT_VOICE_DIR ??
  (process.platform === "win32" ? join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "claude-kit", "voice") : join(homedir(), ".claude-kit", "voice"));
const win = process.platform === "win32";
const nvidia = !flag("cpu") && win && spawnSync("nvidia-smi", ["-L"], { encoding: "utf8" }).status === 0;
const model = option("model") ?? (nvidia ? "large-v3-turbo-q5_0" : "small.en");

const mb = (n) => `${(n / 1e6).toFixed(0)} MB`;

async function download(url, to) {
  const res = await fetch(url, { headers: { "User-Agent": "claude-kit-voice-setup" } });
  if (!res.ok || !res.body) throw new Error(`${url}: ${res.status} ${res.statusText}`);
  const total = Number(res.headers.get("content-length") ?? 0);
  let got = 0;
  let shown = 0;
  const body = Readable.fromWeb(res.body);
  body.on("data", (c) => {
    got += c.length;
    if (got - shown > 25e6 || got === total) {
      shown = got;
      process.stdout.write(`\r  ${mb(got)}${total ? ` of ${mb(total)}` : ""}   `);
    }
  });
  await pipeline(body, createWriteStream(to));
  process.stdout.write("\n");
}

/** The newest release with the build asked for: whisper.cpp names them a few ways over time. */
async function release() {
  const res = await fetch("https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=15", { headers: { "User-Agent": "claude-kit-voice-setup", Accept: "application/vnd.github+json" } });
  if (!res.ok) throw new Error(`GitHub: ${res.status} ${res.statusText}`);
  const wanted = nvidia ? [/^whisper-bin-win-cuda-12[\d.]*-x64\.zip$/, /^whisper-cublas-12[\d.]*-bin-x64\.zip$/] : [/^whisper-bin-x64\.zip$/];
  for (const r of await res.json())
    for (const re of wanted) {
      const a = (r.assets ?? []).find((x) => re.test(x.name));
      if (a) return { tag: r.tag_name, name: a.name, url: a.browser_download_url, size: a.size };
    }
  throw new Error("No whisper.cpp release has a Windows build to download.");
}

async function programs() {
  const r = await release();
  console.log(`whisper.cpp ${r.tag} (${r.name}, ${mb(r.size)})`);
  // The download and its unpacking in a folder of their own, then swapped in.
  mkdirSync(dir, { recursive: true });
  const work = mkdtempSync(join(dir, "download-"));
  try {
    const zip = join(work, r.name);
    await download(r.url, zip);
    const out = join(work, "whisper");
    mkdirSync(out);
    // Windows' own tar (bsdtar) reads zips; Git's GNU tar, first on the PATH in its shell, takes C: for a host.
    const tar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
    const x = spawnSync(existsSync(tar) ? tar : "tar", ["-xf", zip, "-C", out], { stdio: "inherit" });
    if (x.status !== 0) throw new Error("Unpacking the zip didn't work.");
    const target = join(dir, "whisper");
    rmSync(target, { recursive: true, force: true });
    renameSync(out, target);
    console.log(`  → ${target}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

async function getModel() {
  const models = join(dir, "models");
  mkdirSync(models, { recursive: true });
  const file = join(models, `ggml-${model}.bin`);
  if (existsSync(file) && statSync(file).size > 1e6) return console.log(`Model ${model}: already there (${file}).`);
  console.log(`Model ${model}`);
  const part = `${file}.part`;
  await download(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${model}.bin`, part);
  renameSync(part, file);
  console.log(`  → ${file}`);
}

try {
  console.log(`claude-kit voice → ${dir}${nvidia ? " (NVIDIA card: the CUDA build)" : ""}`);
  if (win && !flag("models-only")) await programs();
  else if (!win && !flag("models-only")) console.log("whisper.cpp itself: brew install whisper-cpp (or build it), so whisper-server is on the PATH.");
  await getModel();
  const left = readdirSync(dir).filter((f) => f.startsWith("download-"));
  for (const f of left) rmSync(join(dir, f), { recursive: true, force: true });
  console.log("Done. new ChatHost({ …, voice: whisperCpp() }) finds it there.");
} catch (e) {
  console.error(`Voice setup didn't finish: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
