// Test-only: Photos libraries built from the tables this package reads, in a temp folder laid out the way
// macOS lays out ~/Pictures/Photos Library.photoslibrary. Excluded from the CommonJS build and never imported
// by src/index.ts.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqliteDriver } from "@btkulka/sqlite-store";

export const driver = DatabaseSync as unknown as SqliteDriver;

/** A keyed archive of { first-name: Jane, last-name: Doé, phone-numbers: [+15125550101], version: 2 }, as plutil writes it. */
export const JANE_CARD = Buffer.from("YnBsaXN0MDDUAQIDBAUGLC1YJHZlcnNpb25YJG9iamVjdHNZJGFyY2hpdmVyVCR0b3ASAAGGoK0HCBcYGRobHCAhIigpVSRudWxs0wkKCwwRFldOUy5rZXlzWk5TLm9iamVjdHNWJGNsYXNzpA0ODxCAAoADgASABaQSExQVgAaAB4AIgAuADFpmaXJzdC1uYW1lXXBob25lLW51bWJlcnNZbGFzdC1uYW1lV3ZlcnNpb25USmFuZdIKCx0foR6ACYAKYwBEAG8A6VwrMTUxMjU1NTAxMDHSIyQlJlgkY2xhc3Nlc1okY2xhc3NuYW1loiYnV05TQXJyYXlYTlNPYmplY3QQAtIjJCoroisnXE5TRGljdGlvbmFyeV8QD05TS2V5ZWRBcmNoaXZlctEuL1Ryb290gAEACAARABoAIwAtADIANwBFAEsAUgBaAGUAbABxAHMAdQB3AHkAfgCAAIIAhACGAIgAkwChAKsAswC4AL0AvwDBAMMAygDXANwA5QDwAPMA+wEEAQYBCwEOARsBLQEwATUAAAAAAAACAQAAAAAAAAAwAAAAAAAAAAAAAAAAAAABNw==", "base64");

/** A one-pixel JPEG's first bytes: enough for the crop check. */
export const jpeg = (n: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, n]);

export interface Person {
  pk: number;
  uuid: string;
  full?: string;
  display?: string;
  faces: number;
  uri?: string;
  keyFace?: number;
  matching?: Uint8Array;
  me?: number;
  type?: number;
  merged?: number;
}
export interface Face {
  pk: number;
  person: number;
  asset: number;
  x?: number;
  y?: number;
  size?: number;
}
export interface Asset {
  pk: number;
  uuid: string;
  dir?: string;
  file?: string;
}
export interface Crop {
  person: number;
  face?: number;
  type?: number;
  data: Uint8Array;
}
export interface Library {
  people: Person[];
  faces?: Face[];
  assets?: Asset[];
  crops?: Crop[];
}

/** macOS 26's column names. `old` writes macOS 10.15's: ZGENERICASSET, and a face's ZPERSON and ZASSET. */
export function writeLibrary(library: string, data: Library, old = false): string {
  const path = join(library, "database", "Photos.sqlite");
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const A = old ? "ZGENERICASSET" : "ZASSET";
  const [facePerson, faceAsset] = old ? ["ZPERSON", "ZASSET"] : ["ZPERSONFORFACE", "ZASSETFORFACE"];
  try {
    db.exec(`
      CREATE TABLE ZPERSON (Z_PK INTEGER PRIMARY KEY, ZFACECOUNT INTEGER, ZTYPE INTEGER, ZKEYFACE INTEGER, ZMERGETARGETPERSON INTEGER,
        ZDISPLAYNAME VARCHAR, ZFULLNAME VARCHAR, ZPERSONUUID VARCHAR, ZPERSONURI VARCHAR, ZCONTACTMATCHINGDICTIONARY BLOB, ZISMECONFIDENCE FLOAT);
      CREATE TABLE ZDETECTEDFACE (Z_PK INTEGER PRIMARY KEY, ${facePerson} INTEGER, ${faceAsset} INTEGER, ZCENTERX FLOAT, ZCENTERY FLOAT, ZSIZE FLOAT);
      CREATE TABLE ${A} (Z_PK INTEGER PRIMARY KEY, ZUUID VARCHAR, ZDIRECTORY VARCHAR, ZFILENAME VARCHAR);
      CREATE TABLE ZFACECROP (Z_PK INTEGER PRIMARY KEY, ZTYPE INTEGER, ZFACE INTEGER, ZPERSON INTEGER, ZRESOURCEDATA BLOB);
    `);
    for (const p of data.people) {
      db.prepare(
        "INSERT INTO ZPERSON (Z_PK, ZPERSONUUID, ZFULLNAME, ZDISPLAYNAME, ZFACECOUNT, ZPERSONURI, ZKEYFACE, ZCONTACTMATCHINGDICTIONARY, ZISMECONFIDENCE, ZTYPE, ZMERGETARGETPERSON) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(p.pk, p.uuid, p.full ?? null, p.display ?? null, p.faces, p.uri ?? null, p.keyFace ?? null, p.matching ?? null, p.me ?? 0, p.type ?? 0, p.merged ?? null);
    }
    for (const f of data.faces ?? []) {
      db.prepare(`INSERT INTO ZDETECTEDFACE (Z_PK, ${facePerson}, ${faceAsset}, ZCENTERX, ZCENTERY, ZSIZE) VALUES (?, ?, ?, ?, ?, ?)`).run(f.pk, f.person, f.asset, f.x ?? 0.5, f.y ?? 0.5, f.size ?? 0.1);
    }
    for (const a of data.assets ?? []) db.prepare(`INSERT INTO ${A} (Z_PK, ZUUID, ZDIRECTORY, ZFILENAME) VALUES (?, ?, ?, ?)`).run(a.pk, a.uuid, a.dir ?? null, a.file ?? null);
    for (const c of data.crops ?? []) db.prepare("INSERT INTO ZFACECROP (ZPERSON, ZFACE, ZTYPE, ZRESOURCEDATA) VALUES (?, ?, ?, ?)").run(c.person, c.face ?? null, c.type ?? 5, c.data);
  } finally {
    db.close();
  }
  return path;
}

export interface FakeHome {
  dir: string;
  /** `<home>/Pictures/Photos Library.photoslibrary`. */
  library: string;
}

/** A temp home folder, removed when the test ends. */
export function fakeHome(t: { after(fn: () => void): void }): FakeHome {
  const dir = mkdtempSync(join(tmpdir(), "macos-photos-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return { dir, library: join(dir, "Pictures", "Photos Library.photoslibrary") };
}
