// Small pieces every container reader shares: a seeking reader over a file, latin1
// slices, the text decoders, and the byte-size label the entries use.

import * as fs from "node:fs";

/** The most any one tag block is read. A 64 MB ID3 chunk is a mistake, not a tag. */
export const MAX_BLOCK = 64 << 20;

/** A file opened for reading by position. Reads past the end come back short. */
export interface SeekReader {
  size: number;
  read(pos: number, n: number): Buffer;
  close(): void;
}

export function openReader(file: string): SeekReader {
  const fd = fs.openSync(file, "r");
  const size = fs.fstatSync(fd).size;
  return {
    size,
    read(pos: number, n: number): Buffer {
      const want = Math.max(0, Math.min(n, size - pos, MAX_BLOCK));
      const b = Buffer.alloc(want);
      if (want) fs.readSync(fd, b, 0, want, pos);
      return b;
    },
    close() {
      fs.closeSync(fd);
    },
  };
}

/** A reader over a buffer already in memory, for the same walkers. */
export function bufferReader(buf: Buffer): SeekReader {
  return {
    size: buf.length,
    read(pos: number, n: number): Buffer {
      const s = Math.max(0, Math.min(pos, buf.length));
      return Buffer.from(buf.subarray(s, Math.max(s, Math.min(buf.length, pos + Math.min(n, MAX_BLOCK)))));
    },
    close() {},
  };
}

export const str = (b: Buffer, s: number, e: number, enc: BufferEncoding = "latin1"): string => b.toString(enc, s, e);
export const isTag4 = (s: string): boolean => /^[A-Z0-9]{3,4}$/.test(s);

export function utf16be(b: Buffer): string {
  const s = Buffer.from(b);
  for (let i = 0; i + 1 < s.length; i += 2) {
    const t = s[i];
    s[i] = s[i + 1];
    s[i + 1] = t;
  }
  return s.toString("utf16le");
}

/** Trailing terminators go; inner ones are ID3v2.4's way of writing several values. */
export function clean(s: unknown): string {
  return String(s).replace(/\0+$/g, "").replace(/\0/g, "; ").replace(/\s+$/g, "").trim();
}

/** INFO, bext and the AIFF text chunks declare no encoding: UTF-8 when it decodes as such, else Latin-1. */
export function looseText(b: Buffer): string {
  const s = b.toString("utf8");
  return s.includes("�") ? b.toString("latin1") : s;
}

/** "1.4 MB", the way an entry describes a binary value. */
export function formatBytes(b: number | null | undefined): string {
  if (b == null) return "";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  let n = Number(b);
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}

export const titleCase = (k: string): string => k.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export const u32le = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
export const u32be = (n: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};
