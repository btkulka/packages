import { inflateRawSync } from "node:zlib";

// One file out of a .zip, read whole into memory: enough for a claude.ai data export's conversations.json. A copy of
// Benhäus's src/main/zipEntry.ts, so the skill's one script needs no zip library. Stored and deflated, no zip64.

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** The first entry whose name matches, uncompressed, or undefined when there's none. */
export function zipEntry(zip: Buffer, name: RegExp): Buffer | undefined {
  // The end record sits in the last 64 KB (after a comment at most that long).
  let end = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (zip.readUInt32LE(i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("That file isn't a zip.");
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(at) !== CENTRAL) throw new Error("The zip's directory is damaged.");
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLen = zip.readUInt16LE(at + 28);
    const extraLen = zip.readUInt16LE(at + 30);
    const commentLen = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const entry = zip.toString("utf8", at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + commentLen;
    if (!name.test(entry)) continue;
    if (zip.readUInt32LE(local) !== LOCAL) throw new Error("The zip's entry is damaged.");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + size);
    if (method === 0) return Buffer.from(data);
    if (method === 8) return inflateRawSync(data);
    throw new Error(`The zip packs ${entry} in a way this can't read (method ${method}).`);
  }
  return undefined;
}
