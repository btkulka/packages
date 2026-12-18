// AIFF health: the AIFC header repair (an invalid compressionType FourCC) and the check
// for byte-swapped PCM (the acoustic signature of a broken WAV→AIFF conversion).

import * as fs from "node:fs";
import * as path from "node:path";
import { randomBytes } from "node:crypto";

// FourCC validation mirrors music-metadata's rule: first byte 0x21-0x7e or ©, next
// three bytes 0x20-0x7e, NUL or parens.
const VALID_FOURCC = /^[\x21-\x7e\xa9][\x20-\x7e\x00()]{3}$/;

export interface AiffHeaderDiagnosis {
  kind: "ok" | "not-aiff" | "not-aifc" | "no-comm" | "invalid-compression-type" | "bad-header";
  /** File offset of the compressionType FourCC (AIFC only). */
  compressionTypeOffset?: number;
  currentCompressionType?: string;
}

/**
 * Inspect an AIFF/AIFC header. Plain AIFF has no compressionType to corrupt, so it is
 * "ok"; an AIFC whose COMM compressionType is not a valid FourCC (seen in the wild:
 * 01 00 00 00) is "invalid-compression-type": ffmpeg and music-metadata both refuse it.
 */
export async function diagnoseAiffHeader(filePath: string): Promise<AiffHeaderDiagnosis> {
  const handle = await fs.promises.open(filePath, "r");
  try {
    const size = (await handle.stat()).size;
    const headerBuf = Buffer.alloc(12);
    const { bytesRead } = await handle.read(headerBuf, 0, 12, 0);
    if (bytesRead < 12) return { kind: "bad-header" };
    if (headerBuf.toString("latin1", 0, 4) !== "FORM") return { kind: "not-aiff" };
    const formType = headerBuf.toString("latin1", 8, 12);
    if (formType !== "AIFC") return formType === "AIFF" ? { kind: "ok" } : { kind: "not-aiff" };

    let pos = 12;
    const chunkHeader = Buffer.alloc(8);
    while (pos + 8 <= size) {
      const read = await handle.read(chunkHeader, 0, 8, pos);
      if (read.bytesRead < 8) break;
      const id = chunkHeader.toString("latin1", 0, 4);
      const chunkSize = chunkHeader.readUInt32BE(4);
      if (id === "COMM") {
        if (chunkSize < 22) return { kind: "bad-header" };
        // AIFC COMM: numChannels(2) numSampleFrames(4) sampleSize(2) sampleRate(10) compressionType(4) compressionName(pstring)
        const compTypeOffset = pos + 8 + 18;
        const compTypeBuf = Buffer.alloc(4);
        const r = await handle.read(compTypeBuf, 0, 4, compTypeOffset);
        if (r.bytesRead < 4) return { kind: "bad-header" };
        const compType = compTypeBuf.toString("latin1");
        return {
          kind: VALID_FOURCC.test(compType) ? "ok" : "invalid-compression-type",
          compressionTypeOffset: compTypeOffset,
          currentCompressionType: compType,
        };
      }
      pos += 8 + chunkSize + (chunkSize % 2); // IFF chunks pad to even
    }
    return { kind: "no-comm" };
  } finally {
    await handle.close();
  }
}

export interface AiffRepairResult {
  /** True when the file was rewritten; false when it was already healthy. */
  repaired: boolean;
  offset?: number;
  /** The compressionType that was there before. */
  was?: string;
}

/**
 * Repair an AIFC whose COMM compressionType is invalid by setting it to "NONE"
 * (uncompressed). Safe: the file is copied beside itself, patched, flushed and renamed
 * over the original, so a failure leaves the original untouched.
 * Throws if the file is not an AIFC with that problem (and not already healthy).
 */
export async function repairAiffHeader(filePath: string): Promise<AiffRepairResult> {
  const diag = await diagnoseAiffHeader(filePath);
  if (diag.kind === "ok") return { repaired: false, offset: diag.compressionTypeOffset, was: diag.currentCompressionType };
  if (diag.kind !== "invalid-compression-type" || diag.compressionTypeOffset === undefined) {
    throw new Error(`Cannot repair: file is not an AIFC with an invalid compressionType (${diag.kind}).`);
  }
  const tmp = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomBytes(4).toString("hex")}.part`);
  try {
    await fs.promises.copyFile(filePath, tmp, fs.constants.COPYFILE_EXCL);
    const fh = await fs.promises.open(tmp, "r+");
    try {
      await fh.write(Buffer.from("NONE", "latin1"), 0, 4, diag.compressionTypeOffset);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await fs.promises.rename(tmp, filePath);
  } catch (e) {
    await fs.promises.rm(tmp, { force: true });
    throw e;
  }
  return { repaired: true, offset: diag.compressionTypeOffset, was: diag.currentCompressionType };
}

export type IntegrityResult =
  | { status: "ok" }
  | { status: "byte_swapped"; expectedOrder: "be" | "le"; coherence: { expected: number; swapped: number } }
  | { status: "unknown"; reason: string };

/** PCM compression types whose byte order is known. Others (float, µ-law…) are not checked. */
const PCM_ORDER: Record<string, "be" | "le"> = { NONE: "be", twos: "be", sowt: "le", raw: "be", "in24": "be", "in32": "be", "23ni": "le", "42ni": "le" };

/**
 * Detect byte-swapped PCM in an AIFF/AIFC. Music has adjacent-sample coherence near 1 in
 * its native byte order; byte-swapping collapses it to about 0. If the other order is
 * far more coherent than the one the header claims, the audio was written backwards.
 * Reads the header, the chunk headers and 16 KB of PCM. Never throws.
 */
export async function checkAiffIntegrity(filePath: string): Promise<IntegrityResult> {
  let fd: fs.promises.FileHandle | null = null;
  try {
    fd = await fs.promises.open(filePath, "r");
    const header = Buffer.alloc(12);
    const { bytesRead } = await fd.read(header, 0, header.length, 0);
    if (bytesRead < 12) return { status: "unknown", reason: "file too small" };
    if (header.toString("latin1", 0, 4) !== "FORM") return { status: "unknown", reason: "not a FORM file" };
    const formType = header.toString("latin1", 8, 12);
    if (formType !== "AIFF" && formType !== "AIFC") return { status: "unknown", reason: `unexpected FORM type ${formType}` };

    const fileSize = (await fd.stat()).size;
    let compressionType: string | null = null;
    let bitDepth = 0;
    let channels = 0;
    let ssndOffset = -1;
    let ssndSize = 0;
    let pos = 12;
    const chunkHeader = Buffer.alloc(8);
    while (pos + 8 <= fileSize) {
      const hr = await fd.read(chunkHeader, 0, 8, pos);
      if (hr.bytesRead < 8) break;
      const chunkId = chunkHeader.toString("latin1", 0, 4);
      const chunkSize = chunkHeader.readUInt32BE(4);
      const dataStart = pos + 8;
      if (chunkId === "COMM") {
        const comm = Buffer.alloc(Math.min(Math.max(chunkSize, 8), 64));
        await fd.read(comm, 0, comm.length, dataStart);
        channels = comm.readUInt16BE(0);
        bitDepth = comm.readUInt16BE(6);
        compressionType = formType === "AIFC" && chunkSize >= 22 ? comm.toString("latin1", 18, 22) : "NONE";
      } else if (chunkId === "SSND") {
        const ssndHead = Buffer.alloc(8);
        await fd.read(ssndHead, 0, 8, dataStart);
        const dataOffset = ssndHead.readUInt32BE(0);
        ssndOffset = dataStart + 8 + dataOffset;
        ssndSize = chunkSize - 8 - dataOffset;
        if (compressionType) break;
      }
      pos = dataStart + chunkSize + (chunkSize % 2);
    }

    if (!compressionType) return { status: "unknown", reason: "no COMM chunk" };
    if (ssndOffset < 0) return { status: "unknown", reason: "SSND chunk not found" };
    if (bitDepth !== 16 && bitDepth !== 24 && bitDepth !== 32) return { status: "unknown", reason: `unsupported bit depth ${bitDepth}` };
    const expectedOrder = PCM_ORDER[compressionType];
    if (!expectedOrder) return { status: "unknown", reason: `not integer PCM (${compressionType})` };

    // Sample about a second in, past leading silence and fades.
    const bytesPerSample = bitDepth / 8;
    const SAMPLE_BYTES = 16384 - (16384 % (bytesPerSample * Math.max(1, channels)));
    const skipBytes = 44100 * bytesPerSample * Math.max(1, channels);
    const readFrom = Math.min(ssndOffset + skipBytes, ssndOffset + Math.max(0, ssndSize - SAMPLE_BYTES));
    const pcm = Buffer.alloc(SAMPLE_BYTES);
    const pcmRead = await fd.read(pcm, 0, SAMPLE_BYTES, readFrom);
    if (pcmRead.bytesRead < 1024) return { status: "unknown", reason: "not enough PCM to sample" };

    const step = Math.max(1, channels);
    const be = sampleCoherence(pcm, pcmRead.bytesRead, bitDepth, "be", step);
    const le = sampleCoherence(pcm, pcmRead.bytesRead, bitDepth, "le", step);
    const expected = expectedOrder === "be" ? be : le;
    const swapped = expectedOrder === "be" ? le : be;
    // Real music sits at 0.8-0.99, noise at 0-0.1.
    if (swapped > 0.6 && swapped > expected + 0.4) return { status: "byte_swapped", expectedOrder, coherence: { expected, swapped } };
    return { status: "ok" };
  } catch (err) {
    return { status: "unknown", reason: err instanceof Error ? err.message : "unknown error" };
  } finally {
    if (fd) await fd.close().catch(() => {});
  }
}

/**
 * Lag-1 coherence within one channel: 1 − mean(Δ²) / (2·mean(s²)). About 1 for smooth
 * signals, about 0 for white noise. Clamped to [0, 1]. `step` is the channel count, so
 * neighbours are the same channel's consecutive samples.
 */
function sampleCoherence(buf: Buffer, bytesRead: number, bitDepth: number, order: "be" | "le", step: number): number {
  const bps = bitDepth / 8;
  const numSamples = Math.floor(bytesRead / bps);
  if (numSamples < 64) return 0;
  let sumSq = 0;
  let sumDiffSq = 0;
  for (let c = 0; c < step; c++) {
    let prev = readSample(buf, c * bps, bitDepth, order);
    for (let i = c + step; i < numSamples; i += step) {
      const s = readSample(buf, i * bps, bitDepth, order);
      sumSq += s * s;
      const d = s - prev;
      sumDiffSq += d * d;
      prev = s;
    }
  }
  if (sumSq === 0) return 0;
  return Math.max(0, Math.min(1, 1 - sumDiffSq / (2 * sumSq)));
}

function readSample(buf: Buffer, offset: number, bitDepth: number, order: "be" | "le"): number {
  if (bitDepth === 16) return order === "be" ? buf.readInt16BE(offset) : buf.readInt16LE(offset);
  if (bitDepth === 24) {
    const b0 = buf[offset];
    const b1 = buf[offset + 1];
    const b2 = buf[offset + 2];
    let v = order === "be" ? (b0 << 16) | (b1 << 8) | b2 : b0 | (b1 << 8) | (b2 << 16);
    if (v & 0x800000) v |= ~0xffffff;
    return v;
  }
  return order === "be" ? buf.readInt32BE(offset) : buf.readInt32LE(offset);
}
