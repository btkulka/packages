// Reading the people Photos knows (the People album) from the library's own database.
//
// A library is a folder, `~/Pictures/Photos Library.photoslibrary` by default, with its Core Data store at
// `database/Photos.sqlite`. A person is a row of ZPERSON: their name (ZFULLNAME, ZDISPLAYNAME), how many faces
// are theirs (ZFACECOUNT), the Contacts card they were named from (ZPERSONURI, the card's ZUNIQUEID, the id
// @btkulka/macos-contacts gives), and Photos' copy of that card (ZCONTACTMATCHINGDICTIONARY, a keyed archive).
// A person merged into another keeps a row pointing at it (ZMERGETARGETPERSON) and is left out. Their face is
// ZDETECTEDFACE (ZKEYFACE points at it), and the crop Photos draws in People is a JPEG kept in ZFACECROP.
//
// Columns and tables are looked for before they're read, so a library from another macOS gives what it has:
// macOS 14 and later name a face's person ZPERSONFORFACE and its photo ZASSETFORFACE (before: ZPERSON, ZASSET),
// and macOS 10.15 kept photos in ZGENERICASSET.

import { join } from "node:path";
import { hasColumn, tableSql, type SqliteDriver, type SqliteHandle } from "@btkulka/sqlite-store";
import { withLibrary, type LibraryOptions } from "./open.js";
import { unarchive } from "./plist.js";
import { col, firstColumn, num, text } from "./util.js";

export interface FaceCrop {
  bytes: Uint8Array;
  ext: ".jpg" | ".png" | ".heic";
}

/** Where a person's key face is: the photo, and the face's centre and size as fractions of it. */
export interface KeyFace {
  /** The photo's uuid (ZASSET.ZUUID). */
  asset: string;
  /** The original in the library (`originals/<dir>/<file>`), when Photos says where. With iCloud's Optimize Mac Storage it may not be downloaded. */
  original?: string;
  /** Centre, from the left and from the bottom (Photos' own convention), 0 to 1. */
  x: number;
  y: number;
  /** The face's size as a fraction of the photo's shorter side. */
  size: number;
}

/** What Photos kept of the Contacts card it named someone from. */
export interface MatchedCard {
  firstName?: string;
  lastName?: string;
  phones: string[];
  emails: string[];
}

export interface PhotosPerson {
  /** Photos' own id for them (ZPERSONUUID), the same on every read. */
  uuid: string;
  /** Their full name, else the short one, else "" (someone Photos sees but nobody has named). */
  name: string;
  fullName: string;
  /** The name People shows under the face: "Jane". */
  displayName: string;
  /** Faces of theirs in the library. */
  faces: number;
  /** The Contacts card they were named from, as Contacts' ZUNIQUEID ("…:ABPerson"): `Contact.id` in @btkulka/macos-contacts. */
  contactId?: string;
  /** Photos' copy of that card, which has numbers to match by even when Contacts can't be read. */
  card?: MatchedCard;
  /** Photos is sure this is the library's owner. */
  me?: true;
  /** The face People shows for them, when Photos has drawn it (named people, mostly). */
  crop?: FaceCrop;
  keyFace?: KeyFace;
}

export interface PhotosResult {
  people: PhotosPerson[];
  /** The database read, or looked for. */
  path: string;
  /** Why there is nothing, when that's not simply a library with nobody named: not macOS, no library, no access. */
  reason?: string;
  /** The reason is macOS refusing access: the app needs Full Disk Access (macos-contacts' `responsibleApp`, `FULL_DISK_ACCESS_URL`). */
  denied?: boolean;
}

export interface ReadPeopleOptions extends LibraryOptions {
  /** Also the people nobody has named, with at least `minFaces` faces. Default: named people only. */
  unnamed?: boolean;
  /** The fewest faces someone needs to be listed. Default 1. */
  minFaces?: number;
  /** Read each person's face crop (a JPEG of about 30 KB). Default true. */
  crops?: boolean;
}


function cropOf(v: unknown): FaceCrop | undefined {
  if (!(v instanceof Uint8Array) || v.length < 12) return undefined;
  const b = Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { bytes: v, ext: ".jpg" };
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { bytes: v, ext: ".png" };
  if (b.toString("latin1", 4, 8) === "ftyp" && /^(heic|heix|mif1|msf1)$/.test(b.toString("latin1", 8, 12))) return { bytes: v, ext: ".heic" };
  return undefined;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter(Boolean) : text(v) ? [text(v)] : []);

/** Photos' copy of a Contacts card: first-name, last-name, phone-numbers, email-addresses. */
export function matchedCard(archive: unknown): MatchedCard | undefined {
  if (!(archive instanceof Uint8Array)) return undefined;
  const d = unarchive(archive);
  if (!d || typeof d !== "object" || Array.isArray(d)) return undefined;
  const o = d as Record<string, unknown>;
  const firstName = text(o["first-name"]);
  const lastName = text(o["last-name"]);
  const phones = strings(o["phone-numbers"]);
  const emails = strings(o["email-addresses"] ?? o["emails"]);
  if (!firstName && !lastName && !phones.length && !emails.length) return undefined;
  return { ...(firstName && { firstName }), ...(lastName && { lastName }), phones, emails };
}

interface PersonRow {
  pk: number | bigint;
  uuid: unknown;
  full: unknown;
  display: unknown;
  faces: unknown;
  uri: unknown;
  keyFace: unknown;
  matching: unknown;
  me: unknown;
  type: unknown;
  merged: unknown;
}

/** The people in an open library (readPeople's work; readPhotos uses it too). */
export function peopleIn(db: SqliteHandle, library: string, options: ReadPeopleOptions): PhotosPerson[] {
  const P = "ZPERSON";
  if (!tableSql(db, P)) throw new Error("not a Photos library: no ZPERSON table");
  const rows = db
    .prepare(
      `SELECT Z_PK AS pk, ${[
        ["ZPERSONUUID", "uuid"],
        ["ZFULLNAME", "full"],
        ["ZDISPLAYNAME", "display"],
        ["ZFACECOUNT", "faces"],
        ["ZPERSONURI", "uri"],
        ["ZKEYFACE", "keyFace"],
        ["ZCONTACTMATCHINGDICTIONARY", "matching"],
        ["ZISMECONFIDENCE", "me"],
        ["ZTYPE", "type"],
        ["ZMERGETARGETPERSON", "merged"],
      ]
        .map(([c, a]) => col(db, P, c, a))
        .join(", ")} FROM ${P} ORDER BY Z_PK`,
    )
    .all() as PersonRow[];

  const minFaces = options.minFaces ?? 1;
  const kept = rows.filter((r) => {
    // Merged into someone else, or a face group Photos was told isn't a person.
    if (r.merged != null || num(r.type) < 0) return false;
    const named = Boolean(text(r.full) || text(r.display));
    return (named || options.unnamed === true) && num(r.faces) >= minFaces;
  });

  // Each kept person's key face, and the photo it's in.
  const faces = new Map<number, KeyFace>();
  const F = "ZDETECTEDFACE";
  const assetTable = tableSql(db, "ZASSET") ? "ZASSET" : tableSql(db, "ZGENERICASSET") ? "ZGENERICASSET" : undefined;
  const faceAsset = firstColumn(db, F, "ZASSETFORFACE", "ZASSET");
  const keyFaces = kept.map((r) => num(r.keyFace)).filter(Boolean);
  if (keyFaces.length && assetTable && faceAsset && hasColumn(db, assetTable, "ZUUID")) {
    const A = assetTable;
    const sql =
      `SELECT f.Z_PK AS pk, a.ZUUID AS asset, ${hasColumn(db, A, "ZDIRECTORY") ? "a.ZDIRECTORY" : "NULL"} AS dir, ${hasColumn(db, A, "ZFILENAME") ? "a.ZFILENAME" : "NULL"} AS file, ` +
      `${["ZCENTERX", "ZCENTERY", "ZSIZE"].map((c) => (hasColumn(db, F, c) ? `f.${c}` : "NULL") + ` AS ${c}`).join(", ")} ` +
      `FROM ${F} f JOIN ${A} a ON a.Z_PK = f.${faceAsset} WHERE f.Z_PK IN (${keyFaces.map(() => "?").join(",")})`;
    for (const f of db.prepare(sql).all(...keyFaces) as Record<string, unknown>[]) {
      const asset = text(f.asset);
      if (!asset) continue;
      const original = text(f.dir) && text(f.file) ? join(library, "originals", text(f.dir), text(f.file)) : undefined;
      faces.set(num(f.pk), { asset, ...(original && { original }), x: num(f.ZCENTERX), y: num(f.ZCENTERY), size: num(f.ZSIZE) });
    }
  }

  // The crop People shows: the key face's, else the one Photos made for the person as named (ZTYPE 1), else any.
  const crops = new Map<string, FaceCrop>();
  const C = "ZFACECROP";
  if (options.crops !== false && kept.length && hasColumn(db, C, "ZPERSON") && hasColumn(db, C, "ZRESOURCEDATA")) {
    const byPk = new Map(kept.map((r) => [String(r.pk), r]));
    const rank = (r: Record<string, unknown>, person: PersonRow) => (num(r.face) && num(r.face) === num(person.keyFace) ? 0 : num(r.type) === 1 ? 1 : 2);
    const best = new Map<string, { rank: number; crop: FaceCrop }>();
    const sql = `SELECT ZPERSON AS person, ${col(db, C, "ZFACE", "face")}, ${col(db, C, "ZTYPE", "type")}, ZRESOURCEDATA AS data FROM ${C} WHERE ZPERSON IS NOT NULL AND ZRESOURCEDATA IS NOT NULL ORDER BY Z_PK`;
    for (const r of db.prepare(sql).all() as Record<string, unknown>[]) {
      const person = byPk.get(String(r.person));
      const crop = person && cropOf(r.data);
      if (!person || !crop) continue;
      const k = rank(r, person);
      const had = best.get(String(r.person));
      if (!had || k < had.rank) best.set(String(r.person), { rank: k, crop });
    }
    for (const [pk, b] of best) crops.set(pk, b.crop);
  }

  const people = kept.map((r): PhotosPerson => {
    const fullName = text(r.full);
    const displayName = text(r.display);
    const contactId = text(r.uri);
    const card = matchedCard(r.matching);
    const crop = crops.get(String(r.pk));
    const keyFace = faces.get(num(r.keyFace));
    return {
      uuid: text(r.uuid) || `${library}#${r.pk}`,
      name: fullName || displayName,
      fullName,
      displayName,
      faces: num(r.faces),
      ...(contactId && { contactId }),
      ...(card && { card }),
      ...(num(r.me) >= 0.5 && { me: true as const }),
      ...(crop && { crop }),
      ...(keyFace && { keyFace }),
    };
  });
  // The named first, then whoever is in the most photos.
  return people.sort((a, b) => Number(!a.name) - Number(!b.name) || b.faces - a.faces || a.name.localeCompare(b.name) || a.uuid.localeCompare(b.uuid));
}

/**
 * The people in a Photos library: everyone named in People (and, with `unnamed`, the faces Photos groups but
 * nobody has named), with their Contacts card, face count and face crop. Read-only, and it never throws: off
 * macOS, with no library, or without Full Disk Access the list is empty and `reason` says why.
 *
 * ```ts
 * import { DatabaseSync } from "node:sqlite";
 * const { people, reason } = readPeople(DatabaseSync);
 * ```
 */
export function readPeople(driver: SqliteDriver, options: ReadPeopleOptions = {}): PhotosResult {
  const r = withLibrary(driver, options, (db, library) => peopleIn(db, library, options));
  return r.ok ? { people: r.value, path: r.path } : { people: [], path: r.path, reason: r.reason, ...(r.denied && { denied: true }) };
}
