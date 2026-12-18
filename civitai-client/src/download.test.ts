import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createCivitaiClient, isCivitaiError, type CivitaiModelVersion } from "./index.js";
import { downloadVersion, type DownloadFetch } from "./node.js";

const TOKEN = "0123456789abcdef0123456789abcdef";
const BYTES = new TextEncoder().encode("pretend these are LoRA weights ".repeat(64));
const SHA = createHash("sha256").update(BYTES).digest("hex");

const version = (over: Partial<CivitaiModelVersion> = {}): CivitaiModelVersion => ({
  id: 70,
  modelId: 7,
  name: "v2.0",
  baseModel: "Illustrious",
  trainedWords: ["inkstyle", "ink"],
  model: { name: "Ink Style" },
  files: [{ name: "ink.safetensors", primary: true, sizeKB: BYTES.length / 1024, hashes: { SHA256: SHA.toUpperCase() }, downloadUrl: "https://civitai.com/api/download/models/70" }],
  ...over,
});

/** Civitai's download endpoint redirects to a storage host; the storage serves the bytes (Range honoured). */
function fakeCdn(opts: { gate?: "401" | "login"; body?: Uint8Array } = {}) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetch: DownloadFetch = async (url, init) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ url, headers });
    const host = new URL(url).host;
    if (host === "civitai.com") {
      if (opts.gate === "401" && !headers.Authorization) return new Response("Unauthorized", { status: 401 });
      if (opts.gate === "login" && !headers.Authorization) return new Response(null, { status: 307, headers: { location: "/login?returnUrl=x" } });
      return new Response(null, { status: 307, headers: { location: "https://storage.example.net/file?sig=1" } });
    }
    const body = opts.body ?? BYTES;
    const range = headers.Range?.match(/^bytes=(\d+)-$/);
    if (range) {
      const from = Number(range[1]);
      return new Response(body.slice(from), { status: 206, headers: { "content-length": String(body.length - from) } });
    }
    return new Response(body, { status: 200, headers: { "content-length": String(body.length) } });
  };
  return { fetch, calls };
}

const tmp = () => mkdtempSync(join(tmpdir(), "civitai-dl-"));

test("download: token to civitai.com only, dropped on the redirect; hash checked; .part renamed", async () => {
  const dir = tmp();
  try {
    const cdn = fakeCdn();
    const phases: string[] = [];
    const r = await downloadVersion({ client: createCivitaiClient({ token: TOKEN }), version: version(), destDir: dir, fetch: cdn.fetch, onProgress: (e) => phases.push(e.phase) });
    assert.equal(cdn.calls[0]!.headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(cdn.calls[1]!.headers.Authorization, undefined);
    assert.equal(r.storageHost, "storage.example.net");
    assert.equal(r.sha256, SHA);
    assert.equal(r.verified, true);
    assert.equal(r.trigger, "inkstyle");
    assert.deepEqual(readFileSync(join(dir, "ink.safetensors")), Buffer.from(BYTES));
    assert.equal(existsSync(join(dir, "ink.safetensors.part")), false);
    assert.deepEqual(phases.slice(-2), ["verifying", "done"]);
    // Again: the file is there with the right hash, nothing is fetched.
    const again = await downloadVersion({ client: createCivitaiClient({ token: TOKEN }), version: version(), destDir: dir, fetch: cdn.fetch });
    assert.equal(again.reused, true);
    assert.equal(cdn.calls.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("download: slug naming, and resuming a .part with a Range request", async () => {
  const dir = tmp();
  try {
    writeFileSync(join(dir, "ink-style__v2-0.safetensors.part"), BYTES.slice(0, 100));
    const cdn = fakeCdn();
    const r = await downloadVersion({ client: createCivitaiClient(), version: version(), destDir: dir, fileName: "slug", fetch: cdn.fetch });
    assert.equal(r.fileName, "ink-style__v2-0.safetensors");
    assert.equal(r.resumed, true);
    assert.equal(cdn.calls[1]!.headers.Range, "bytes=100-");
    assert.equal(r.sha256, SHA);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("download: a gated file without a token is needs-auth (401 or a /login redirect); with one refused, key-refused", async () => {
  const dir = tmp();
  try {
    for (const gate of ["401", "login"] as const) {
      await assert.rejects(downloadVersion({ client: createCivitaiClient(), version: version(), destDir: dir, fetch: fakeCdn({ gate }).fetch }), (e) => isCivitaiError(e, "needs-auth"));
    }
    const refuse: DownloadFetch = async () => new Response("no", { status: 401 });
    await assert.rejects(downloadVersion({ client: createCivitaiClient({ token: TOKEN }), version: version(), destDir: dir, fetch: refuse }), (e) => isCivitaiError(e, "key-refused"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("download: a wrong hash deletes the partial file; site-only versions and a different existing file refuse", async () => {
  const dir = tmp();
  try {
    const bad = fakeCdn({ body: new TextEncoder().encode("tampered") });
    await assert.rejects(downloadVersion({ client: createCivitaiClient(), version: version(), destDir: dir, fetch: bad.fetch }), (e) => isCivitaiError(e, "hash-mismatch"));
    assert.equal(existsSync(join(dir, "ink.safetensors.part")), false);
    await assert.rejects(downloadVersion({ client: createCivitaiClient(), version: version({ usageControl: "Generation" }), destDir: dir, fetch: bad.fetch }), (e) => isCivitaiError(e, "not-downloadable"));
    writeFileSync(join(dir, "ink.safetensors"), "something else");
    await assert.rejects(downloadVersion({ client: createCivitaiClient(), version: version(), destDir: dir, fetch: fakeCdn().fetch }), (e) => isCivitaiError(e, "exists-different"));
    const replaced = await downloadVersion({ client: createCivitaiClient(), version: version(), destDir: dir, fetch: fakeCdn().fetch, onExisting: "replace" });
    assert.equal(replaced.sha256, SHA);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("download: a dry run stops at the storage host and writes nothing", async () => {
  const dir = tmp();
  try {
    const cdn = fakeCdn();
    const r = await downloadVersion({ client: createCivitaiClient({ token: TOKEN }), version: version(), destDir: dir, fetch: cdn.fetch, dryRun: true });
    assert.equal(r.dryRun, true);
    assert.equal(r.storageHost, "storage.example.net");
    assert.equal(cdn.calls.length, 1);
    assert.equal(existsSync(join(dir, "ink.safetensors")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
