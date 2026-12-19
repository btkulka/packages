#!/usr/bin/env node
// Sets up claude-kit's local voice (@btkulka/claude-kit/voice) in the voice
// folder (CLAUDE_KIT_VOICE_DIR, else %LOCALAPPDATA%\claude-kit\voice, else
// ~/.claude-kit/voice): whisper.cpp and a model to hear with, Piper and a
// voice to speak with. What's there already is kept.
//
//   node scripts/voice-setup.mjs                 both: whisper.cpp's CUDA build with an NVIDIA card (large-v3-turbo),
//                                                else its CPU one (small.en); Piper with en_US-lessac-medium
//   node scripts/voice-setup.mjs --update        download the programs again, newest
//   node scripts/voice-setup.mjs --cpu           whisper.cpp's CPU build, whatever the card
//   node scripts/voice-setup.mjs --model base.en     another whisper model (tiny, base, small, medium, large-v3-turbo-q5_0…:
//                                                https://huggingface.co/ggerganov/whisper.cpp/tree/main)
//   node scripts/voice-setup.mjs --voice en_US-ryan-high   another Piper voice (https://rhasspy.github.io/piper-samples)
//   node scripts/voice-setup.mjs --no-whisper | --no-piper   only the other one
//   node scripts/voice-setup.mjs --models-only   no programs (a Mac: brew install whisper-cpp puts whisper on the PATH)
//
// whisper.cpp comes from github.com/ggml-org/whisper.cpp (Windows builds),
// Piper from github.com/rhasspy/piper's last standalone release (2023.11.14-2,
// no Python needed), the models from Hugging Face.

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
const exe = win ? ".exe" : "";
const nvidia = !flag("cpu") && win && spawnSync("nvidia-smi", ["-L"], { encoding: "utf8" }).status === 0;
const model = option("model") ?? (nvidia ? "large-v3-turbo-q5_0" : "small.en");
const voice = option("voice") ?? "en_US-lessac-medium";
const programs = !flag("models-only");
const update = flag("update");

const mb = (n) => `${(n / 1e6).toFixed(0)} MB`;
const UA = { "User-Agent": "claude-kit-voice-setup" };

async function download(url, to) {
  const res = await fetch(url, { headers: UA });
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

/** A program under `root`, a few folders down (a release's archive has its own Release/ or piper/). */
function findUnder(root, name, depth = 3) {
  if (!existsSync(root)) return undefined;
  if (existsSync(join(root, name))) return join(root, name);
  if (depth <= 0) return undefined;
  for (const d of readdirSync(root, { withFileTypes: true })) {
    const found = d.isDirectory() && findUnder(join(root, d.name), name, depth - 1);
    if (found) return found;
  }
  return undefined;
}

/** A release's archive, downloaded and unpacked into dir/<into>, in place of what was there (in a folder of its own until then). */
async function install(asset, into) {
  mkdirSync(dir, { recursive: true });
  const work = mkdtempSync(join(dir, "download-"));
  try {
    const file = join(work, asset.name);
    await download(asset.url, file);
    const out = join(work, into);
    mkdirSync(out);
    // Windows' own tar (bsdtar) reads zips; Git's GNU tar, first on the PATH in its shell, takes C: for a host.
    const tar = win ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    const x = spawnSync(existsSync(tar) || !win ? tar : "tar", ["-xf", file, "-C", out], { stdio: "inherit" });
    if (x.status !== 0) throw new Error(`Unpacking ${asset.name} didn't work.`);
    const target = join(dir, into);
    rmSync(target, { recursive: true, force: true });
    renameSync(out, target);
    console.log(`  → ${target}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/* --------------------------------------------------------------- whisper */

/** The newest whisper.cpp release with the build asked for: it names them a few ways over time. */
async function whisperRelease() {
  const res = await fetch("https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=15", { headers: { ...UA, Accept: "application/vnd.github+json" } });
  if (!res.ok) throw new Error(`GitHub: ${res.status} ${res.statusText}`);
  const wanted = nvidia ? [/^whisper-bin-win-cuda-12[\d.]*-x64\.zip$/, /^whisper-cublas-12[\d.]*-bin-x64\.zip$/] : [/^whisper-bin-x64\.zip$/];
  for (const r of await res.json())
    for (const re of wanted) {
      const a = (r.assets ?? []).find((x) => re.test(x.name));
      if (a) return { tag: r.tag_name, name: a.name, url: a.browser_download_url, size: a.size };
    }
  throw new Error("No whisper.cpp release has a Windows build to download.");
}

async function whisper() {
  if (programs && win) {
    if (!update && findUnder(join(dir, "whisper"), `whisper-server${exe}`)) console.log("whisper.cpp: already there (--update for the newest).");
    else {
      const r = await whisperRelease();
      console.log(`whisper.cpp ${r.tag} (${r.name}, ${mb(r.size)})`);
      await install(r, "whisper");
    }
  } else if (programs) console.log("whisper.cpp itself: brew install whisper-cpp (or build it), so whisper-server is on the PATH.");
  const models = join(dir, "models");
  mkdirSync(models, { recursive: true });
  const file = join(models, `ggml-${model}.bin`);
  if (existsSync(file) && statSync(file).size > 1e6) return console.log(`Whisper model ${model}: already there.`);
  console.log(`Whisper model ${model}`);
  await download(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${model}.bin`, `${file}.part`);
  renameSync(`${file}.part`, file);
  console.log(`  → ${file}`);
}

/* ----------------------------------------------------------------- piper */

const PIPER_RELEASE = "2023.11.14-2";
const PIPER_BUILD = { win32: "piper_windows_amd64.zip", darwin: process.arch === "arm64" ? "piper_macos_aarch64.tar.gz" : "piper_macos_x64.tar.gz", linux: process.arch === "arm64" ? "piper_linux_aarch64.tar.gz" : "piper_linux_x86_64.tar.gz" };

async function piper() {
  if (programs) {
    if (!update && findUnder(join(dir, "piper"), `piper${exe}`)) console.log("Piper: already there (--update to fetch it again).");
    else {
      const name = PIPER_BUILD[process.platform];
      if (!name) throw new Error(`Piper has no build for ${process.platform}.`);
      console.log(`Piper ${PIPER_RELEASE} (${name})`);
      await install({ name, url: `https://github.com/rhasspy/piper/releases/download/${PIPER_RELEASE}/${name}` }, "piper");
    }
  }
  // A voice is its model and the model's config, where voices.json says they are.
  const voices = join(dir, "piper-voices");
  mkdirSync(voices, { recursive: true });
  const onnx = join(voices, `${voice}.onnx`);
  if (existsSync(onnx) && existsSync(`${onnx}.json`)) return console.log(`Piper voice ${voice}: already there.`);
  const base = "https://huggingface.co/rhasspy/piper-voices/resolve/main";
  const list = await (await fetch(`${base}/voices.json`, { headers: UA })).json();
  const entry = list[voice];
  if (!entry) throw new Error(`There's no Piper voice ${voice}. Some: ${Object.keys(list).filter((k) => k.startsWith("en_")).slice(0, 8).join(", ")}…`);
  const path = Object.keys(entry.files).find((f) => f.endsWith(".onnx"));
  console.log(`Piper voice ${voice} (${entry.quality}, ${mb(entry.files[path].size_bytes)})`);
  await download(`${base}/${path}.json`, `${onnx}.json`);
  await download(`${base}/${path}`, `${onnx}.part`);
  renameSync(`${onnx}.part`, onnx);
  console.log(`  → ${onnx}`);
}

try {
  console.log(`claude-kit voice → ${dir}`);
  if (!flag("no-whisper")) await whisper();
  if (!flag("no-piper")) await piper();
  if (existsSync(dir)) for (const f of readdirSync(dir).filter((f) => f.startsWith("download-"))) rmSync(join(dir, f), { recursive: true, force: true });
  console.log("Done. new ChatHost({ …, voice: localVoice() }) finds them there.");
} catch (e) {
  console.error(`Voice setup didn't finish: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
