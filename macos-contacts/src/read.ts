// Reading Contacts' stores.
//
// Contacts keeps Core Data SQLite stores: ~/Library/Application Support/AddressBook/AddressBook-v22.abcddb
// and one per account (iCloud, Google, Exchange) under Sources/<UUID>/. A person's row is in
// ZABCDRECORD, their numbers in ZABCDPHONENUMBER and addresses in ZABCDEMAILADDRESS, each pointing
// back with ZOWNER. Every column but the keys is looked for before it's read (hasColumn), so a
// store from another macOS that lacks one still gives what it has.

import { accessSync, constants, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { hasColumn, openDatabase, tableSql, type SqliteDriver, type SqliteHandle } from "@btkulka/sqlite-store";
import { accessHint, isPermissionError } from "./access.js";
import { handleKey } from "./handle.js";

export interface ContactPhone {
  /** As Contacts has it: "(512) 555-0101". */
  number: string;
  /** "mobile", "home", "work", a custom label, or "". */
  label: string;
  /** `handleKey(number)`. */
  key: string;
}

export interface ContactEmail {
  address: string;
  label?: string;
  /** `handleKey(address)`. */
  key: string;
}

export interface ContactDetail { value: string; label?: string }
export interface ContactPhoto { bytes: Uint8Array; ext: ".jpg" | ".png" | ".gif" | ".webp" }
export interface Contact {
  /** Contacts' own id for the record (ZUNIQUEID). */
  id: string;
  /** "first last", else the nickname, else the organization, else "". */
  name: string;
  firstName: string;
  lastName: string;
  nickname: string;
  organization: string;
  phones: ContactPhone[];
  emails: ContactEmail[];
  birthday?: string;
  photo?: ContactPhoto;
  middleName?: string;
  maidenName?: string;
  jobTitle?: string;
  department?: string;
  addresses?: ContactDetail[];
  websites?: ContactDetail[];
  socialProfiles?: ContactDetail[];
  relationships?: ContactDetail[];
  importantDates?: ContactDetail[];
  notes?: string;
}

export interface ContactSource {
  /** The store's file (or the AddressBook folder, when it couldn't be listed). */
  path: string;
  /** Contacts read from it. */
  count: number;
  /** Why it couldn't be read. The other sources are read all the same. */
  error?: string;
  /** The error is macOS refusing access: the app needs Full Disk Access (`responsibleApp`, `FULL_DISK_ACCESS_URL`). */
  denied?: boolean;
}

export interface ContactsResult {
  contacts: Contact[];
  sources: ContactSource[];
  /** Why there is nothing, when that's not simply an empty address book: not macOS, no store, no access. */
  reason?: string;
}

export interface ReadContactsOptions {
  /** The stores to read. Default: `contactsDatabases(home)`. */
  paths?: readonly string[];
  /** The home folder to look in. Default: this user's. */
  home?: string;
  /** Default `process.platform`. Without `paths` or `home`, anything but "darwin" reads nothing. */
  platform?: NodeJS.Platform;
  /** Include profile fields and photographs when importing. */
  rich?: boolean;
}

const STORE = "AddressBook-v22.abcddb";

const addressBook = (home: string) => join(home, "Library", "Application Support", "AddressBook");

const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** The stores under a home folder, the main one first, and the error that stopped the search, if one did. */
function findStores(home: string): { root: string; paths: string[]; error?: unknown } {
  const root = addressBook(home);
  const paths: string[] = [];
  try {
    // Listing is what macOS refuses; a stat of a file inside only says "not there".
    readdirSync(root);
  } catch (e) {
    return { root, paths, ...((e as { code?: string }).code === "ENOENT" ? {} : { error: e }) };
  }
  if (isFile(join(root, STORE))) paths.push(join(root, STORE));
  let accounts: string[] = [];
  try {
    accounts = readdirSync(join(root, "Sources")).sort();
  } catch (e) {
    // No Sources folder: an address book with no accounts.
    if ((e as { code?: string }).code !== "ENOENT") return { root, paths, error: e };
  }
  for (const account of accounts) {
    const store = join(root, "Sources", account, STORE);
    if (isFile(store)) paths.push(store);
  }
  return { root, paths };
}

/**
 * The Contacts stores on this Mac: the main one, then one per account under `Sources/`.
 * Empty off macOS (unless a `home` is given to look in), when there are none, and when
 * macOS refuses the listing; `readContacts` says which.
 */
export function contactsDatabases(home?: string): string[] {
  if (home === undefined && process.platform !== "darwin") return [];
  return findStores(home ?? homedir()).paths;
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Contacts' built-in labels are stored as `_$!<Mobile>!$_`; a custom one as typed. */
function cleanLabel(v: unknown): string {
  const label = text(v);
  const builtIn = /^_\$!<(.*)>!\$_$/.exec(label);
  return builtIn ? builtIn[1].toLowerCase() : label;
}

/** `column AS alias` when the table has it, else `NULL AS alias`. */
const pick = (db: SqliteHandle, table: string, column: string, alias: string): string => `${hasColumn(db, table, column) ? column : "NULL"} AS ${alias}`;

interface RecordRow {
  pk: number | bigint;
  id: unknown;
  first: unknown;
  last: unknown;
  nick: unknown;
  org: unknown;
  middle: unknown;
  maiden: unknown;
  job: unknown;
  department: unknown;
  birthday: unknown;
  birthdayYear: unknown;
  birthdayYearless: unknown;
  thumbnail: unknown;
  image: unknown;
  imageReference: unknown;
  noteId: unknown;
}

function birthdayOf(row: Pick<RecordRow, "birthday" | "birthdayYear" | "birthdayYearless">, hasYear: boolean, allowFuture = false): string | undefined {
  const value = row.birthday ?? (row.birthdayYearless ? row.birthdayYearless : undefined);
  const date = typeof value === "number" ? new Date(Date.UTC(2001, 0, 1) + value * 1000) :
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? new Date(value.slice(0, 10) + "T00:00:00Z") : undefined;
  if (!date || !Number.isFinite(date.getTime())) return undefined;
  const year = typeof row.birthdayYear === "number" && row.birthdayYear > 1604 ? row.birthdayYear :
    !hasYear && row.birthday != null && date.getUTCFullYear() > 1604 ? date.getUTCFullYear() : undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  const month = date.getUTCMonth() + 1, day = date.getUTCDate();
  if (year && ((!allowFuture && year > new Date().getUTCFullYear()) || day > new Date(Date.UTC(year, month, 0)).getUTCDate())) return undefined;
  return `${year ?? "-"}-${pad(month)}-${pad(day)}`;
}

function detectPhoto(value: unknown): ContactPhoto | undefined {
  if (!(value instanceof Uint8Array) || value.length < 12 || value.length > 20 * 1024 * 1024) return undefined;
  const b = Buffer.from(value);
  const ext = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? ".jpg" :
    b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? ".png" :
    /^GIF8[79]a$/.test(b.toString("ascii", 0, 6)) ? ".gif" :
    b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" ? ".webp" : undefined;
  return ext ? { bytes: value, ext } : undefined;
}

function photoFiles(path: string): Map<string, string> {
  const root = dirname(path), files = new Map<string,string>();
  for (const folder of [join(root, "Images"), join(root, ".AddressBook-v22_SUPPORT", "_EXTERNAL_DATA"), join(root, "AddressBook-v22_SUPPORT", "_EXTERNAL_DATA")]) {
    try { for (const name of readdirSync(folder)) if (!files.has(name)) files.set(name, join(folder,name)); }
    catch { /* optional folder */ }
  }
  return files;
}

function contactPhoto(row: RecordRow, files: Map<string, string>): ContactPhoto | undefined {
  const embedded = detectPhoto(row.thumbnail) ?? detectPhoto(row.image);
  if (embedded) return embedded;
  const id = text(row.id);
  const refs = [id, id.split(":")[0], text(row.imageReference)];
  for (const value of [row.thumbnail, row.image]) {
    // Core Data sometimes stores a reference containing an external file's UUID.
    if (value instanceof Uint8Array && value.length < 256) {
      const ref = Buffer.from(value).toString("ascii").match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i)?.[0];
      if (ref) refs.push(ref);
    }
  }
  for (const ref of new Set(refs.filter(x => /^[a-z0-9_:.\-]{1,160}$/i.test(x) && basename(x) === x && x !== "." && x !== ".."))) {
    for (const suffix of ["", ".jpg", ".jpeg", ".png"]) {
      const file = files.get(ref + suffix);
      if (!file) continue;
      try {
        const stat = statSync(file);
        if (stat.isFile() && stat.size <= 20 * 1024 * 1024) {
          const photo = detectPhoto(readFileSync(file));
          if (photo) return photo;
        }
      } catch { /* no photograph at this location */ }
    }
  }
  return undefined;
}

function details(db: SqliteHandle, table: string, columns: string[], format: (row: Record<string, unknown>) => string): Map<string, ContactDetail[]> {
  const by = new Map<string, ContactDetail[]>();
  if (!hasColumn(db, table, "ZOWNER")) return by;
  const select = [...columns, "ZLABEL"].map(c => pick(db, table, c, c));
  const rows = db.prepare(`SELECT ZOWNER AS owner, ${select.join(", ")} FROM ${table} ORDER BY Z_PK`).all() as Record<string, unknown>[];
  for (const row of rows) {
    const value = format(row);
    if (!value) continue;
    const label = cleanLabel(row.ZLABEL), owner = String(row.owner);
    const list = by.get(owner) ?? [];
    if (!list.some(d => d.value === value && d.label === label)) list.push({ value, ...(label && { label }) });
    by.set(owner, list);
  }
  return by;
}

function readStore(db: SqliteHandle, path: string, rich: boolean): Contact[] {
  if (!tableSql(db, "ZABCDRECORD")) throw new Error("not a Contacts store: no ZABCDRECORD table");
  const R = "ZABCDRECORD";
  const records = db
    .prepare(
      `SELECT Z_PK AS pk, ${pick(db, R, "ZUNIQUEID", "id")}, ${pick(db, R, "ZFIRSTNAME", "first")}, ${pick(db, R, "ZLASTNAME", "last")}, ` +
        `${pick(db, R, "ZNICKNAME", "nick")}, ${pick(db, R, "ZORGANIZATION", "org")}` +
        (rich ? ", " + [["ZMIDDLENAME","middle"],["ZMAIDENNAME","maiden"],["ZJOBTITLE","job"],["ZDEPARTMENT","department"],["ZBIRTHDAY","birthday"],["ZBIRTHDAYYEAR","birthdayYear"],["ZBIRTHDAYYEARLESS","birthdayYearless"],["ZTHUMBNAILIMAGEDATA","thumbnail"],["ZIMAGEDATA","image"],["ZIMAGEREFERENCE","imageReference"],["ZNOTE","noteId"]].map(([c,a]) => pick(db,R,c,a)).join(", ") : "") +
        ` FROM ${R} ORDER BY Z_PK`,
    )
    .all() as RecordRow[];

  const phones = new Map<string, ContactPhone[]>();
  const P = "ZABCDPHONENUMBER";
  if (hasColumn(db, P, "ZOWNER") && hasColumn(db, P, "ZFULLNUMBER")) {
    const order = hasColumn(db, P, "ZORDERINGINDEX") ? "ZORDERINGINDEX, Z_PK" : "Z_PK";
    const rows = db.prepare(`SELECT ZOWNER AS owner, ZFULLNUMBER AS number, ${pick(db, P, "ZLABEL", "label")} FROM ${P} WHERE ZOWNER IS NOT NULL ORDER BY ${order}`).all() as {
      owner: number | bigint;
      number: unknown;
      label: unknown;
    }[];
    for (const row of rows) {
      const number = text(row.number);
      const key = handleKey(number);
      if (!key) continue;
      const list = phones.get(String(row.owner)) ?? [];
      if (!list.some((p) => p.key === key)) list.push({ number, label: cleanLabel(row.label), key });
      phones.set(String(row.owner), list);
    }
  }

  const emails = new Map<string, ContactEmail[]>();
  const E = "ZABCDEMAILADDRESS";
  if (hasColumn(db, E, "ZOWNER") && (hasColumn(db, E, "ZADDRESS") || hasColumn(db, E, "ZADDRESSNORMALIZED"))) {
    const order = hasColumn(db, E, "ZORDERINGINDEX") ? "ZORDERINGINDEX, Z_PK" : "Z_PK";
    const rows = db
      .prepare(`SELECT ZOWNER AS owner, ${pick(db, E, "ZADDRESS", "address")}, ${pick(db, E, "ZADDRESSNORMALIZED", "normalized")}, ${pick(db, E, "ZLABEL", "label")} FROM ${E} WHERE ZOWNER IS NOT NULL ORDER BY ${order}`)
      .all() as { owner: number | bigint; address: unknown; normalized: unknown; label: unknown }[];
    for (const row of rows) {
      const address = text(row.address) || text(row.normalized);
      const key = handleKey(address);
      if (!key) continue;
      const list = emails.get(String(row.owner)) ?? [];
      if (!list.some((m) => m.key === key)) list.push({ address, key, ...(rich && cleanLabel(row.label) && { label: cleanLabel(row.label) }) });
      emails.set(String(row.owner), list);
    }
  }

  const addresses = rich ? details(db, "ZABCDPOSTALADDRESS", ["ZSTREET","ZCITY","ZSTATE","ZZIPCODE","ZCOUNTRYNAME"], r => [text(r.ZSTREET), text(r.ZCITY), [text(r.ZSTATE),text(r.ZZIPCODE)].filter(Boolean).join(" "), text(r.ZCOUNTRYNAME)].filter(Boolean).join(", ")) : new Map();
  const websites = rich ? details(db, "ZABCDURLADDRESS", ["ZURL"], r => text(r.ZURL)) : new Map();
  const socialProfiles = rich ? details(db, "ZABCDSOCIALPROFILE", ["ZURLSTRING","ZSERVICENAME","ZUSERNAME"], r => text(r.ZURLSTRING) || [text(r.ZSERVICENAME),text(r.ZUSERNAME)].filter(Boolean).join(" · ")) : new Map();
  const relationships = rich ? details(db, "ZABCDRELATEDNAME", ["ZNAME"], r => text(r.ZNAME)) : new Map();
  const dateYear = rich && hasColumn(db, "ZABCDCONTACTDATE", "ZDATEYEAR");
  const importantDates = rich ? details(db, "ZABCDCONTACTDATE", ["ZDATE","ZDATEYEAR","ZDATEYEARLESS"], r =>
    birthdayOf({ birthday:r.ZDATE, birthdayYear:r.ZDATEYEAR, birthdayYearless:r.ZDATEYEARLESS }, dateYear, true) ?? "") : new Map();
  const notes = new Map<string, string>();
  if (rich && hasColumn(db, "ZABCDNOTE", "ZTEXT") && hasColumn(db, "ZABCDNOTE", "ZCONTACT")) {
    for (const n of db.prepare("SELECT ZCONTACT AS contact, ZTEXT AS note FROM ZABCDNOTE ORDER BY Z_PK").all() as {contact: number; note: unknown}[]) {
      if (text(n.note)) notes.set(String(n.contact), text(n.note));
    }
  }
  const files = rich ? photoFiles(path) : new Map<string,string>();
  const yearColumn = rich && hasColumn(db, R, "ZBIRTHDAYYEAR");
  const contacts: Contact[] = [];
  for (const row of records) {
    const firstName = text(row.first);
    const lastName = text(row.last);
    const nickname = text(row.nick);
    const organization = text(row.org);
    const own = { phones: phones.get(String(row.pk)) ?? [], emails: emails.get(String(row.pk)) ?? [] };
    const name = [firstName, lastName].filter(Boolean).join(" ") || nickname || organization;
    // ZABCDRECORD also holds groups and the like: rows with no person's name and nothing to reach them by.
    if (!name && !own.phones.length && !own.emails.length) continue;
    const base = { id: text(row.id) || `${path}#${row.pk}`, name, firstName, lastName, nickname, organization, ...own };
    if (!rich) { contacts.push(base); continue; }
    const birthday = birthdayOf(row, yearColumn), photo = contactPhoto(row, files), key = String(row.pk);
    contacts.push({ ...base, ...(birthday && { birthday }), ...(photo && { photo }),
      ...(text(row.middle) && { middleName: text(row.middle) }), ...(text(row.maiden) && { maidenName: text(row.maiden) }),
      ...(text(row.job) && { jobTitle: text(row.job) }), ...(text(row.department) && { department: text(row.department) }),
      ...(addresses.has(key) && { addresses: addresses.get(key) }), ...(websites.has(key) && { websites: websites.get(key) }),
      ...(socialProfiles.has(key) && { socialProfiles: socialProfiles.get(key) }), ...(relationships.has(key) && { relationships: relationships.get(key) }),
      ...(importantDates.has(key) && { importantDates: importantDates.get(key) }),
      ...(notes.has(key) && { notes: notes.get(key) }),
    });
  }
  return contacts;
}

/**
 * Every contact in every store, with each store's count or the reason it couldn't be read. One
 * account that fails doesn't hide the others, and nothing here throws: off macOS, with no store,
 * or without Full Disk Access the list is empty and `reason` says why.
 *
 * The same record in two stores (one ZUNIQUEID) is listed once. The same person kept as separate
 * records in two accounts stays two contacts here; `contactIndex` merges those.
 *
 * ```ts
 * import { DatabaseSync } from "node:sqlite";
 * const { contacts, sources, reason } = readContacts(DatabaseSync);
 * ```
 */
export function readContacts(driver: SqliteDriver, options: ReadContactsOptions = {}): ContactsResult {
  const sources: ContactSource[] = [];
  let paths = options.paths;
  if (!paths) {
    const platform = options.platform ?? process.platform;
    if (options.home === undefined && platform !== "darwin") {
      return { contacts: [], sources, reason: `Contacts are read from macOS's own files; this is ${platform}.` };
    }
    const found = findStores(options.home ?? homedir());
    if (found.error) {
      const denied = isPermissionError(found.error);
      sources.push({ path: found.root, count: 0, error: message(found.error), ...(denied ? { denied } : {}) });
      if (!found.paths.length) return { contacts: [], sources, reason: denied ? accessHint("Contacts") : message(found.error) };
    }
    if (!found.paths.length) return { contacts: [], sources, reason: `No Contacts store in ${found.root}.` };
    paths = found.paths;
  }

  const contacts: Contact[] = [];
  const seen = new Set<string>();
  for (const path of paths) {
    let db: SqliteHandle | undefined;
    try {
      // A file macOS hides reads as missing to SQLite; asking the file system first keeps the real reason.
      accessSync(path, constants.R_OK);
      db = openDatabase(driver, path, { readOnly: true, synchronous: false });
      let count = 0;
      for (const contact of readStore(db, path, options.rich === true)) {
        if (seen.has(contact.id)) continue;
        seen.add(contact.id);
        contacts.push(contact);
        count++;
      }
      sources.push({ path, count });
    } catch (e) {
      const denied = isPermissionError(e);
      sources.push({ path, count: 0, error: message(e), ...(denied ? { denied } : {}) });
    } finally {
      try {
        db?.close();
      } catch {
        // nothing to do about a handle that won't close
      }
    }
  }
  const read = sources.some((s) => !s.error);
  const denied = sources.some((s) => s.denied);
  return { contacts, sources, ...(!read && denied ? { reason: accessHint("Contacts") } : {}) };
}
