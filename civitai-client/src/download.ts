// Downloading a model version's file (Node only: `@btkulka/civitai-client/node`).
//
// The version's file list comes from the API (no key needed). The download itself is followed by hand, hop by hop:
// the token goes as `Authorization: Bearer` to Civitai's own hosts only and is dropped on the redirect to the
// storage host. The file is written as `<name>.part` (resumed with a Range request when one is already there),
// hashed as it arrives, checked against the SHA256 Civitai lists, and only then renamed to its real name. A file
// already in place with the right hash is reused.

import { createHash, type Hash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import { hostOf, type CivitaiClient } from "./client.js";
import { CivitaiError } from "./errors.js";
import { fileBytes, fileSha256, pickPrimaryFile, pickThumbUrl, pickTrigger, safeFileName, slugFileName, versionModelName } from "./pick.js";
import type { CivitaiFile, CivitaiModelVersion } from "./types.js";

/** Hosts the token may be sent to. Anything else (the storage host a download redirects to) gets no token. */
export const TOKEN_HOSTS = ["civitai.com", "www.civitai.com", "civitai.red", "www.civitai.red"] as const;

export type DownloadPhase = "downloading" | "verifying" | "done" | "failed";

/** Progress, in the shape orson's install UI reads. */
export interface DownloadProgress {
  versionId: number;
  fileName: string;
  receivedBytes: number;
  totalBytes: number | null;
  phase: DownloadPhase;
  message?: string;
}

export interface FileNameContext {
  version: CivitaiModelVersion;
  file: CivitaiFile;
  modelName: string;
}

export type DownloadFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface DownloadOptions {
  /** The API client: its token is the one sent to Civitai's hosts. */
  client: CivitaiClient;
  /** The version to download, by id (looked up), or its record when the caller has it already. */
  versionId?: number;
  version?: CivitaiModelVersion;
  /** The folder the file lands in (created). */
  destDir: string;
  /** Pick the file whose name contains this (case-insensitive) instead of the primary one. */
  file?: string;
  /**
   * The name on disk: "original" (default: Civitai's file name, made safe for Windows), "slug"
   * (`<model>__<version>.<ext>`, orson's naming), or a function.
   */
  fileName?: "original" | "slug" | ((ctx: FileNameContext) => string);
  /** A different file already has the name: "error" (default) or "replace". */
  onExisting?: "error" | "replace";
  /** Carry on from a `.part` already there. Default true. */
  resume?: boolean;
  /** Resolve the download up to the storage host and stop: nothing is written. */
  dryRun?: boolean;
  onProgress?: (e: DownloadProgress) => void;
  /** Least time between "downloading" events. Default 200 ms. */
  progressIntervalMs?: number;
  signal?: AbortSignal;
  /** Give up when no bytes arrive for this long. Default 60 000. */
  stallTimeoutMs?: number;
  /** Hosts the token may go to. Default TOKEN_HOSTS plus the client's API host. */
  tokenHosts?: string[];
  /** Default 10. */
  maxRedirects?: number;
  /** Default global fetch. It must support `redirect: "manual"` (Node's does). */
  fetch?: DownloadFetch;
  /** Default the client's User-Agent. */
  userAgent?: string;
}

export interface DownloadResult {
  path: string;
  fileName: string;
  bytes: number;
  /** SHA256 of the file on disk (lower-case hex); "" for a dry run. */
  sha256: string;
  /** Civitai listed a SHA256 and the file matches it. */
  verified: boolean;
  /** The file was already there with the right hash: nothing was downloaded. */
  reused: boolean;
  /** The download carried on from a `.part`. */
  resumed: boolean;
  dryRun: boolean;
  /** Where the bytes came from (the storage host), when a download was made or planned. */
  storageHost: string | null;
  versionId: number;
  modelId: number | null;
  modelName: string;
  versionName: string;
  baseModel: string | null;
  trainedWords: string[];
  /** The first trained word: the trigger phrase. */
  trigger: string;
  thumbnailUrl: string | null;
  file: CivitaiFile;
}

/** SHA256 of a file, lower-case hex. */
export function sha256File(path: string, signal?: AbortSignal): Promise<string> {
  return hashInto(createHash("sha256"), path, signal).then((h) => h.digest("hex"));
}

function hashInto(hash: Hash, path: string, signal?: AbortSignal): Promise<Hash> {
  return new Promise((resolve, reject) => {
    const s = createReadStream(path, { signal });
    s.on("data", (c) => hash.update(c));
    s.on("end", () => resolve(hash));
    s.on("error", reject);
  });
}

const isRedirect = (status: number) => status >= 300 && status < 400;

/**
 * Download a version's file into `destDir`, checked by SHA256. Throws CivitaiError: "not-downloadable",
 * "no-file", "needs-auth" (no token and the file wants a sign-in), "key-refused", "exists-different",
 * "hash-mismatch", "not-found", "http", "timeout", "aborted".
 */
export async function downloadVersion(o: DownloadOptions): Promise<DownloadResult> {
  const { client } = o;
  let version = o.version;
  if (!version) {
    if (o.versionId == null) throw new CivitaiError("no-file", "downloadVersion needs a versionId or a version.");
    version = await client.version(o.versionId, { signal: o.signal });
  }
  const versionId = version.id;
  if (version.usageControl && version.usageControl !== "Download") {
    throw new CivitaiError("not-downloadable", `Version ${versionId} is "${version.usageControl}" only on Civitai: it can't be downloaded.`);
  }
  const file = pickPrimaryFile(version.files, o.file);
  if (!file) {
    const names = (version.files ?? []).map((f) => f.name).join(", ") || "none";
    throw new CivitaiError("no-file", `No file${o.file ? ` matching "${o.file}"` : ""} in version ${versionId} (files: ${names}).`);
  }
  const downloadUrl = file.downloadUrl ?? version.downloadUrl;
  if (!downloadUrl) throw new CivitaiError("no-file", `Version ${versionId}'s file has no download URL.`);

  let modelName = versionModelName(version);
  if (!modelName && version.modelId != null && o.fileName === "slug") {
    modelName = (await client.findModel(version.modelId, { signal: o.signal }).catch(() => null))?.name?.trim() || null;
  }
  const model = modelName ?? `civitai-${version.modelId ?? versionId}`;
  const naming = o.fileName ?? "original";
  const fileName = safeFileName(
    typeof naming === "function" ? naming({ version, file, modelName: model }) : naming === "slug" ? slugFileName(model, version.name ?? `v${versionId}`, file.name) : (file.name ?? `${versionId}.safetensors`),
  );
  const dest = join(o.destDir, fileName);
  const part = `${dest}.part`;
  const want = fileSha256(file);
  const expectedBytes = fileBytes(file);

  const base = {
    path: dest,
    fileName,
    versionId,
    modelId: version.modelId ?? null,
    modelName: model,
    versionName: version.name ?? `v${versionId}`,
    baseModel: version.baseModel ?? null,
    trainedWords: Array.isArray(version.trainedWords) ? version.trainedWords : [],
    trigger: pickTrigger(version.trainedWords),
    thumbnailUrl: pickThumbUrl(version.images),
    file,
  };
  const progress = (phase: DownloadPhase, receivedBytes: number, totalBytes: number | null, message?: string) =>
    o.onProgress?.({ versionId, fileName, receivedBytes, totalBytes, phase, ...(message ? { message } : {}) });

  // Already here?
  if (existsSync(dest)) {
    const size = statSync(dest).size;
    const sha = want || expectedBytes === null || size === expectedBytes ? await sha256File(dest, o.signal) : "";
    const same = want ? sha === want : expectedBytes !== null && size === expectedBytes;
    if (same) {
      progress("done", size, size, "already here");
      return { ...base, bytes: size, sha256: sha, verified: !!want, reused: true, resumed: false, dryRun: !!o.dryRun, storageHost: null };
    }
    if ((o.onExisting ?? "error") === "error") {
      throw new CivitaiError("exists-different", `A different file named ${fileName} is already in ${o.destDir}; move it first.`);
    }
  }

  const fetchImpl: DownloadFetch = o.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const tokenHosts = new Set([...(o.tokenHosts ?? TOKEN_HOSTS), hostOf(client.baseUrl)].map((h) => h.toLowerCase()));
  const ua = o.userAgent ?? client.headersFor(client.baseUrl)["User-Agent"] ?? "btkulka-civitai-client";
  const resume = o.resume ?? true;
  const have = resume && !o.dryRun && existsSync(part) ? statSync(part).size : 0;

  // A controller for the whole transfer: the caller's signal, and the stall timer.
  const ac = new AbortController();
  const onAbort = () => ac.abort(o.signal?.reason);
  if (o.signal?.aborted) throw new CivitaiError("aborted", "The download was aborted.", { kind: "aborted" });
  o.signal?.addEventListener("abort", onAbort, { once: true });
  const stallMs = o.stallTimeoutMs ?? 60_000;
  let stalled = false;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  const kick = () => {
    if (stallTimer) clearTimeout(stallTimer);
    if (stallMs > 0 && Number.isFinite(stallMs))
      stallTimer = setTimeout(() => {
        stalled = true;
        ac.abort();
      }, stallMs);
  };
  const fail = (err: unknown): CivitaiError => {
    if (err instanceof CivitaiError) return err;
    if (o.signal?.aborted) return new CivitaiError("aborted", "The download was aborted.", { kind: "aborted", cause: err });
    if (stalled) return new CivitaiError("timeout", `The download stalled: nothing for ${stallMs / 1000} s.`, { kind: "timeout", cause: err });
    return new CivitaiError("network", `The download failed: ${err instanceof Error ? err.message : String(err)}`, { kind: "network", cause: err });
  };

  let sink: WriteStream | undefined;
  let received = 0;
  let total: number | null = expectedBytes;
  try {
    // Follow the redirects by hand, so the token never leaves Civitai.
    let url = downloadUrl;
    let res: Response | undefined;
    for (let hop = 0; ; hop++) {
      if (hop > (o.maxRedirects ?? 10)) throw new CivitaiError("http", `Too many redirects downloading version ${versionId}.`, { url });
      const host = hostOf(url);
      const sendToken = !!client.token && tokenHosts.has(host);
      if (o.dryRun && !tokenHosts.has(host)) {
        return { ...base, bytes: expectedBytes ?? 0, sha256: "", verified: false, reused: false, resumed: false, dryRun: true, storageHost: host };
      }
      const headers: Record<string, string> = { "User-Agent": ua };
      if (sendToken) headers.Authorization = `Bearer ${client.token}`;
      if (have > 0 && !tokenHosts.has(host)) headers.Range = `bytes=${have}-`;
      kick();
      const r = await fetchImpl(url, { headers, redirect: "manual", signal: ac.signal });
      const location = r.headers.get("location") ?? "";
      // A gated file answers 401 to a script and a redirect to /login to a browser.
      if (r.status === 401 || r.status === 403 || (isRedirect(r.status) && /\/login\b/.test(location))) {
        await r.body?.cancel().catch(() => {});
        throw client.token
          ? new CivitaiError("key-refused", "Civitai refused the token for this file (expired, or the model is early access).", { status: r.status, url })
          : new CivitaiError("needs-auth", "This file needs a Civitai sign-in: give the client an API key (Benhäus › Settings › Credentials › civitai/orson).", { status: r.status, url });
      }
      if (isRedirect(r.status) && location) {
        await r.body?.cancel().catch(() => {});
        url = new URL(location, url).toString();
        continue;
      }
      if (r.status === 404) throw new CivitaiError("not-found", `Version ${versionId}'s file wasn't found (404).`, { status: 404, url });
      if (r.status === 416 && have > 0) {
        // The part is already whole (or longer): start over.
        await r.body?.cancel().catch(() => {});
        rmSync(part, { force: true });
        return downloadVersion({ ...o, version, resume: false });
      }
      if (!r.ok || !r.body) {
        const text = await r.text().catch(() => "");
        throw new CivitaiError("http", `Download of version ${versionId} failed (HTTP ${r.status})${text ? `: ${text.replace(/\s+/g, " ").slice(0, 200)}` : ""}.`, { status: r.status, url });
      }
      if (o.dryRun) {
        await r.body.cancel().catch(() => {});
        return { ...base, bytes: expectedBytes ?? 0, sha256: "", verified: false, reused: false, resumed: false, dryRun: true, storageHost: host };
      }
      res = r;
      break;
    }

    const storageHost = hostOf(res.url || url);
    const resumed = have > 0 && res.status === 206;
    const len = Number(res.headers.get("content-length"));
    if (Number.isFinite(len) && len > 0) total = resumed ? have + len : len;
    mkdirSync(o.destDir, { recursive: true });
    const hash = createHash("sha256");
    if (resumed) await hashInto(hash, part, o.signal);
    received = resumed ? have : 0;
    sink = createWriteStream(part, { flags: resumed ? "a" : "w" });
    const sinkError = new Promise<never>((_, reject) => sink!.once("error", reject));
    sinkError.catch(() => {});
    const reader = res.body!.getReader();
    let last = 0;
    const every = o.progressIntervalMs ?? 200;
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), sinkError]);
      if (done) break;
      kick();
      hash.update(value);
      received += value.byteLength;
      if (!sink.write(value)) await Promise.race([new Promise<void>((r) => sink!.once("drain", () => r())), sinkError]);
      const now = Date.now();
      if (now - last >= every) {
        last = now;
        progress("downloading", received, total);
      }
    }
    await new Promise<void>((resolve, reject) => sink!.end((err?: Error | null) => (err ? reject(err) : resolve())));
    sink = undefined;
    if (stallTimer) clearTimeout(stallTimer);

    progress("verifying", received, total ?? received);
    const sha = hash.digest("hex");
    if (want && sha !== want) {
      rmSync(part, { force: true });
      throw new CivitaiError("hash-mismatch", `Hash mismatch for ${fileName}: got ${sha.slice(0, 12)}…, Civitai lists ${want.slice(0, 12)}…; the partial file was deleted.`);
    }
    if (existsSync(dest)) rmSync(dest, { force: true });
    renameSync(part, dest);
    progress("done", received, received);
    return { ...base, bytes: received, sha256: sha, verified: !!want, reused: false, resumed, dryRun: false, storageHost };
  } catch (err) {
    const e = fail(err);
    if (sink) await new Promise<void>((r) => sink!.end(() => r()));
    progress("failed", received, total, e.message);
    throw e;
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    o.signal?.removeEventListener("abort", onAbort);
  }
}
