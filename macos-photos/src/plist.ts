// Binary property lists (bplist00) and NSKeyedArchiver archives, read only as far as Photos needs: Photos keeps
// what it knew of a person's Contacts card (ZPERSON.ZCONTACTMATCHINGDICTIONARY) as a keyed archive of an
// NSDictionary of strings and arrays. Everything here answers undefined for what it can't read and never throws.

export type PlistValue = null | boolean | number | bigint | string | Uint8Array | Date | PlistValue[] | { [key: string]: PlistValue } | PlistUid;

/** A keyed archive's reference to one of its `$objects`. */
export class PlistUid {
  constructor(readonly value: number) {}
}

const MAGIC = "bplist00";

/** A binary property list's top object, or undefined when the bytes aren't one. */
export function parseBplist(bytes: Uint8Array): PlistValue | undefined {
  try {
    return parse(bytes);
  } catch {
    return undefined;
  }
}

function parse(bytes: Uint8Array): PlistValue {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 40 || b.toString("latin1", 0, 8) !== MAGIC) throw new Error("not a bplist00");
  const t = b.length - 32;
  const offsetSize = b[t + 6];
  const refSize = b[t + 7];
  const count = Number(b.readBigUInt64BE(t + 8));
  const top = Number(b.readBigUInt64BE(t + 16));
  const table = Number(b.readBigUInt64BE(t + 24));
  if (!offsetSize || !refSize || count <= 0 || top >= count || table + count * offsetSize > t) throw new Error("bad trailer");

  const uint = (at: number, size: number): number => {
    let n = 0;
    for (let i = 0; i < size; i++) n = n * 256 + b[at + i];
    return n;
  };
  const offset = (ref: number) => uint(table + ref * offsetSize, offsetSize);
  const seen = new Set<number>();

  const object = (ref: number): PlistValue => {
    if (ref >= count) throw new Error("bad ref");
    if (seen.has(ref)) throw new Error("cycle");
    seen.add(ref);
    try {
      return read(offset(ref));
    } finally {
      seen.delete(ref);
    }
  };

  /** A length nibble of 0xF means the length follows as an int object. */
  const length = (at: number): [number, number] => {
    const n = b[at] & 0x0f;
    if (n !== 0x0f) return [n, at + 1];
    const size = 1 << (b[at + 1] & 0x0f);
    return [uint(at + 2, size), at + 2 + size];
  };

  const read = (at: number): PlistValue => {
    const marker = b[at];
    const kind = marker >> 4;
    const low = marker & 0x0f;
    switch (kind) {
      case 0x0:
        if (marker === 0x08) return false;
        if (marker === 0x09) return true;
        return null;
      case 0x1: {
        const size = 1 << low;
        if (size === 8) return b.readBigInt64BE(at + 1);
        if (size === 16) return b.readBigInt64BE(at + 9);
        return uint(at + 1, size);
      }
      case 0x2:
        return low === 2 ? b.readFloatBE(at + 1) : b.readDoubleBE(at + 1);
      case 0x3:
        // Seconds since 2001-01-01.
        return new Date(Date.UTC(2001, 0, 1) + b.readDoubleBE(at + 1) * 1000);
      case 0x4: {
        const [n, start] = length(at);
        return new Uint8Array(b.subarray(start, start + n));
      }
      case 0x5: {
        const [n, start] = length(at);
        return b.toString("latin1", start, start + n);
      }
      case 0x6: {
        const [n, start] = length(at);
        const units = Buffer.from(b.subarray(start, start + n * 2));
        units.swap16();
        return units.toString("utf16le");
      }
      case 0x8:
        return new PlistUid(uint(at + 1, low + 1));
      case 0xa:
      case 0xc: {
        const [n, start] = length(at);
        return Array.from({ length: n }, (_, i) => object(uint(start + i * refSize, refSize)));
      }
      case 0xd: {
        const [n, start] = length(at);
        const out: { [key: string]: PlistValue } = {};
        for (let i = 0; i < n; i++) {
          const key = object(uint(start + i * refSize, refSize));
          if (typeof key === "string") out[key] = object(uint(start + (n + i) * refSize, refSize));
        }
        return out;
      }
      default:
        throw new Error(`marker 0x${marker.toString(16)}`);
    }
  };

  return object(top);
}

/**
 * What an NSKeyedArchiver archive holds, as plain values: dictionaries (`NS.keys`/`NS.objects`), arrays and sets
 * (`NS.objects`), strings (`NS.string` too), numbers and data; `$null` is null. Undefined when it isn't one.
 */
export function unarchive(bytes: Uint8Array): unknown {
  const root = parseBplist(bytes);
  if (!root || typeof root !== "object" || Array.isArray(root) || root instanceof PlistUid || root instanceof Uint8Array || root instanceof Date) return undefined;
  const objects = root.$objects;
  const top = root.$top;
  if (root.$archiver !== "NSKeyedArchiver" || !Array.isArray(objects) || !top || typeof top !== "object" || Array.isArray(top)) return undefined;
  const start = (top as Record<string, PlistValue>).root ?? Object.values(top)[0];
  const seen = new Set<number>();

  const decode = (v: PlistValue | undefined): unknown => {
    if (!(v instanceof PlistUid)) return plain(v);
    if (seen.has(v.value)) return undefined;
    seen.add(v.value);
    try {
      return plain(objects[v.value]);
    } finally {
      seen.delete(v.value);
    }
  };

  const plain = (v: PlistValue | undefined): unknown => {
    if (v === "$null") return null;
    if (v === undefined || v === null || typeof v !== "object" || v instanceof Uint8Array || v instanceof Date) return v;
    if (v instanceof PlistUid) return decode(v);
    if (Array.isArray(v)) return v.map(decode);
    if (Array.isArray(v["NS.keys"]) && Array.isArray(v["NS.objects"])) {
      const keys = v["NS.keys"].map(decode);
      const values = v["NS.objects"];
      return Object.fromEntries(keys.flatMap((k, i) => (typeof k === "string" ? [[k, decode(values[i])]] : [])));
    }
    if (Array.isArray(v["NS.objects"])) return v["NS.objects"].map(decode);
    if ("NS.string" in v) return decode(v["NS.string"]);
    if ("NS.bytes" in v) return decode(v["NS.bytes"]);
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "$class").map(([k, x]) => [k, decode(x)]));
  };

  return decode(start);
}
