// Test-only: Contacts stores built from the three tables this package reads, in a temp home
// folder laid out the way macOS lays out ~/Library/Application Support/AddressBook.
// Excluded from the CommonJS build and never imported by src/index.ts.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SqliteDriver } from "@btkulka/sqlite-store";

export const driver = DatabaseSync as unknown as SqliteDriver;

export interface Person {
  id: string;
  first?: string;
  last?: string;
  nick?: string;
  org?: string;
  /** `[number, label]`; the label as Contacts stores it (`_$!<Mobile>!$_`). */
  phones?: [string, string?][];
  emails?: string[];
}

const SCHEMA = `
  CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, ZUNIQUEID VARCHAR, ZFIRSTNAME VARCHAR, ZLASTNAME VARCHAR, ZNICKNAME VARCHAR, ZORGANIZATION VARCHAR);
  CREATE TABLE ZABCDPHONENUMBER (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZORDERINGINDEX INTEGER, ZFULLNUMBER VARCHAR, ZLABEL VARCHAR);
  CREATE TABLE ZABCDEMAILADDRESS (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZORDERINGINDEX INTEGER, ZADDRESS VARCHAR, ZADDRESSNORMALIZED VARCHAR, ZLABEL VARCHAR);
`;

/** Write a store at `path` (its folders made) holding `people`. `schema` replaces the tables, for a store from another macOS. */
export function writeStore(path: string, people: Person[], schema = SCHEMA): string {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec(schema);
    people.forEach((p, i) => {
      const pk = i + 1;
      db.prepare("INSERT INTO ZABCDRECORD (Z_PK, ZUNIQUEID, ZFIRSTNAME, ZLASTNAME, ZNICKNAME, ZORGANIZATION) VALUES (?, ?, ?, ?, ?, ?)").run(
        pk,
        p.id,
        p.first ?? null,
        p.last ?? null,
        p.nick ?? null,
        p.org ?? null,
      );
      (p.phones ?? []).forEach(([number, label], n) => {
        db.prepare("INSERT INTO ZABCDPHONENUMBER (ZOWNER, ZORDERINGINDEX, ZFULLNUMBER, ZLABEL) VALUES (?, ?, ?, ?)").run(pk, n, number, label ?? null);
      });
      (p.emails ?? []).forEach((address, n) => {
        db.prepare("INSERT INTO ZABCDEMAILADDRESS (ZOWNER, ZORDERINGINDEX, ZADDRESS, ZADDRESSNORMALIZED) VALUES (?, ?, ?, ?)").run(pk, n, address, address.toLowerCase());
      });
    });
  } finally {
    db.close();
  }
  return path;
}

export interface FakeHome {
  /** The home folder. */
  dir: string;
  /** `<home>/Library/Application Support/AddressBook`. */
  addressBook: string;
  /** The main store's path. */
  main: string;
  /** An account's store path, under `Sources/<account>/`. */
  account(name: string): string;
}

/** A temp home folder, removed when the test ends. */
export function fakeHome(t: { after(fn: () => void): void }): FakeHome {
  const dir = mkdtempSync(join(tmpdir(), "macos-contacts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const addressBook = join(dir, "Library", "Application Support", "AddressBook");
  return {
    dir,
    addressBook,
    main: join(addressBook, "AddressBook-v22.abcddb"),
    account: (name) => join(addressBook, "Sources", name, "AddressBook-v22.abcddb"),
  };
}
