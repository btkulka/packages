import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { contactsDatabases, readContacts } from "./read.js";
import { driver, fakeHome, writeStore } from "./testing/stores.js";

const JANE = { id: "A1:ABPerson", first: "Jane", last: "Doe", phones: [["(512) 555-0101", "_$!<Mobile>!$_"]] as [string, string?][], emails: ["Jane@Example.com"] };

test("contactsDatabases lists the main store, then each account's", (t) => {
  const home = fakeHome(t);
  writeStore(home.main, []);
  writeStore(home.account("B-icloud"), []);
  writeStore(home.account("A-google"), []);
  // A Sources folder with no store in it (an account being set up) is skipped.
  mkdirSync(dirname(home.account("C-empty")), { recursive: true });
  assert.deepEqual(contactsDatabases(home.dir), [home.main, home.account("A-google"), home.account("B-icloud")]);
});

test("contactsDatabases is empty where there is no address book", (t) => {
  assert.deepEqual(contactsDatabases(fakeHome(t).dir), []);
});

test("readContacts reads names, phones and emails from every store", (t) => {
  const home = fakeHome(t);
  writeStore(home.main, [JANE]);
  writeStore(home.account("icloud"), [
    { id: "B1:ABPerson", nick: "Sparky", phones: [["512.555.0199"]] },
    { id: "B2:ABPerson", org: "Acme Plumbing", phones: [["+1 512 555 0142", "Front desk"]] },
    { id: "B3:ABPerson", phones: [["22000"]] },
  ]);
  const { contacts, sources, reason } = readContacts(driver, { home: home.dir });
  assert.equal(reason, undefined);
  assert.deepEqual(sources, [
    { path: home.main, count: 1 },
    { path: home.account("icloud"), count: 3 },
  ]);
  assert.deepEqual(contacts[0], {
    id: "A1:ABPerson",
    name: "Jane Doe",
    firstName: "Jane",
    lastName: "Doe",
    nickname: "",
    organization: "",
    phones: [{ number: "(512) 555-0101", label: "mobile", key: "5125550101" }],
    emails: [{ address: "Jane@Example.com", key: "jane@example.com" }],
  });
  // The nickname, then the organization, stand in for a missing name; a custom label is kept as typed.
  assert.deepEqual(
    contacts.slice(1).map((c) => [c.name, c.phones[0].label, c.phones[0].key]),
    [
      ["Sparky", "", "5125550199"],
      ["Acme Plumbing", "Front desk", "5125550142"],
      ["", "", "22000"],
    ],
  );
});

test("a missing Sources folder is an address book with no accounts", (t) => {
  const home = fakeHome(t);
  writeStore(home.main, [JANE]);
  const { contacts, sources } = readContacts(driver, { home: home.dir });
  assert.deepEqual(sources, [{ path: home.main, count: 1 }]);
  assert.equal(contacts.length, 1);
});

test("one account that can't be read doesn't hide the others", (t) => {
  const home = fakeHome(t);
  writeStore(home.account("a-good"), [JANE]);
  mkdirSync(dirname(home.account("b-broken")), { recursive: true });
  writeFileSync(home.account("b-broken"), "this is not a database, and says so at some length");
  writeStore(home.account("c-other-app"), [], "CREATE TABLE notes (id INTEGER PRIMARY KEY);");
  writeStore(home.account("d-good"), [{ id: "D1:ABPerson", first: "Sam" }]);

  const { contacts, sources, reason } = readContacts(driver, { home: home.dir });
  assert.deepEqual(
    contacts.map((c) => c.name),
    ["Jane Doe", "Sam"],
  );
  assert.equal(reason, undefined);
  assert.deepEqual(
    sources.map((s) => [s.count, Boolean(s.error), Boolean(s.denied)]),
    [
      [1, false, false],
      [0, true, false],
      [0, true, false],
      [1, false, false],
    ],
  );
  assert.match(sources[2].error ?? "", /no ZABCDRECORD table/);
});

test("the same record in two stores is listed once, and rows that are nobody are left out", (t) => {
  const home = fakeHome(t);
  writeStore(home.main, [JANE, { id: "G1:ABGroup" }]);
  writeStore(home.account("icloud"), [JANE]);
  const { contacts, sources } = readContacts(driver, { home: home.dir });
  assert.equal(contacts.length, 1);
  assert.deepEqual(
    sources.map((s) => s.count),
    [1, 0],
  );
});

test("a store from another macOS that lacks a column gives what it has", (t) => {
  const home = fakeHome(t);
  writeStore(
    home.main,
    [],
    `CREATE TABLE ZABCDRECORD (Z_PK INTEGER PRIMARY KEY, ZUNIQUEID VARCHAR, ZFIRSTNAME VARCHAR, ZLASTNAME VARCHAR);
     CREATE TABLE ZABCDPHONENUMBER (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZFULLNUMBER VARCHAR);
     INSERT INTO ZABCDRECORD VALUES (1, 'A1', 'Jane', 'Doe');
     INSERT INTO ZABCDPHONENUMBER VALUES (1, 1, '512-555-0101');`,
  );
  const { contacts } = readContacts(driver, { home: home.dir });
  assert.deepEqual(contacts, [
    { id: "A1", name: "Jane Doe", firstName: "Jane", lastName: "Doe", nickname: "", organization: "", phones: [{ number: "512-555-0101", label: "", key: "5125550101" }], emails: [] },
  ]);
});

test("explicit paths are read wherever they are, and a missing one is that source's error", (t) => {
  const home = fakeHome(t);
  const copy = writeStore(home.account("copied"), [JANE]);
  const { contacts, sources } = readContacts(driver, { paths: [copy, `${copy}.gone`], platform: "win32" });
  assert.equal(contacts.length, 1);
  assert.equal(sources[1].count, 0);
  assert.match(sources[1].error ?? "", /ENOENT/);
  assert.equal(sources[1].denied, undefined);
});

test("off macOS nothing is read and the reason says so", () => {
  const result = readContacts(driver, { platform: "win32" });
  assert.deepEqual(result.contacts, []);
  assert.deepEqual(result.sources, []);
  assert.match(result.reason ?? "", /macOS/);
});

test("no address book at all is a reason, not an error", (t) => {
  const home = fakeHome(t);
  const result = readContacts(driver, { home: home.dir });
  assert.deepEqual(result.contacts, []);
  assert.match(result.reason ?? "", /No Contacts store/);
});

// chmod can't take a file away from its owner on Windows, or from root.
const canDeny = process.platform !== "win32" && process.getuid?.() !== 0;

function restoring<T>(path: string, mode: number, fn: () => T): T {
  try {
    return fn();
  } finally {
    chmodSync(path, mode);
  }
}

test("a store the system won't let us read is marked denied", { skip: !canDeny }, (t) => {
  const home = fakeHome(t);
  writeStore(home.account("a-good"), [JANE]);
  const locked = writeStore(home.account("b-locked"), [{ id: "L1", first: "Locked" }]);
  chmodSync(locked, 0o000);
  // Given back before the test ends: the temp home can't be removed otherwise.
  const { contacts, sources, reason } = restoring(locked, 0o600, () => readContacts(driver, { home: home.dir }));
  assert.equal(contacts.length, 1);
  assert.equal(sources[1].denied, true);
  assert.match(sources[1].error ?? "", /EACCES|EPERM/);
  // Something was read, so the refusal is that source's, not the whole answer's.
  assert.equal(reason, undefined);
});

test("a folder the system won't let us list reads nothing and asks for Full Disk Access", { skip: !canDeny }, (t) => {
  const home = fakeHome(t);
  writeStore(home.main, [JANE]);
  chmodSync(home.addressBook, 0o000);
  const [stores, { contacts, sources, reason }] = restoring(home.addressBook, 0o700, () => [contactsDatabases(home.dir), readContacts(driver, { home: home.dir })] as const);
  assert.deepEqual(stores, []);
  assert.deepEqual(contacts, []);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].path, home.addressBook);
  assert.equal(sources[0].denied, true);
  assert.match(reason ?? "", /Full Disk Access to read Contacts/);
});

test("rich import reads date-only birthdays, contact photos and optional profile tables", t => {
  const home = fakeHome(t);
  writeStore(home.main, [JANE, {id:"B2",first:"Second"}]);
  const db = new DatabaseSync(home.main);
  db.exec(`ALTER TABLE ZABCDRECORD ADD COLUMN ZBIRTHDAY REAL;
    ALTER TABLE ZABCDRECORD ADD COLUMN ZBIRTHDAYYEAR INTEGER;
    ALTER TABLE ZABCDRECORD ADD COLUMN ZTHUMBNAILIMAGEDATA BLOB;
    ALTER TABLE ZABCDRECORD ADD COLUMN ZJOBTITLE TEXT;
    ALTER TABLE ZABCDRECORD ADD COLUMN ZDEPARTMENT TEXT;
    CREATE TABLE ZABCDPOSTALADDRESS (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZSTREET TEXT, ZCITY TEXT, ZLABEL TEXT);
    CREATE TABLE ZABCDURLADDRESS (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZURL TEXT, ZLABEL TEXT);
    CREATE TABLE ZABCDSOCIALPROFILE (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZURLSTRING TEXT, ZSERVICENAME TEXT, ZUSERNAME TEXT);
    CREATE TABLE ZABCDRELATEDNAME (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZNAME TEXT, ZLABEL TEXT);
    CREATE TABLE ZABCDNOTE (Z_PK INTEGER PRIMARY KEY, ZCONTACT INTEGER, ZTEXT TEXT);
    CREATE TABLE ZABCDCONTACTDATE (Z_PK INTEGER PRIMARY KEY, ZOWNER INTEGER, ZDATE REAL, ZDATEYEAR INTEGER, ZLABEL TEXT);
    INSERT INTO ZABCDPOSTALADDRESS VALUES (1,1,'1 Main St','Austin','work');
    INSERT INTO ZABCDURLADDRESS VALUES (1,1,'https://example.org','work');
    INSERT INTO ZABCDSOCIALPROFILE VALUES (1,1,NULL,'LinkedIn','jane');
    INSERT INTO ZABCDRELATEDNAME VALUES (1,1,'Sam','sibling');
    INSERT INTO ZABCDNOTE VALUES (1,1,'Met at a conference');
  `);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=", "base64");
  const cocoa = (y:number,m:number,d:number) => (Date.UTC(y,m-1,d)-Date.UTC(2001,0,1))/1000;
  db.prepare("UPDATE ZABCDRECORD SET ZBIRTHDAY=?,ZBIRTHDAYYEAR=?,ZTHUMBNAILIMAGEDATA=?, ZJOBTITLE=?,ZDEPARTMENT=? WHERE Z_PK=1").run(cocoa(1995,3,4),1995,png,"Engineer","Research");
  db.prepare("UPDATE ZABCDRECORD SET ZBIRTHDAY=?, ZBIRTHDAYYEAR=0 WHERE Z_PK=2").run(cocoa(2000,2,29));
  db.prepare("INSERT INTO ZABCDCONTACTDATE VALUES (1,1,?,2020,'anniversary')").run(cocoa(2020,6,21));
  db.close();
  mkdirSync(join(dirname(home.main),"Images"),{recursive:true});
  writeFileSync(join(dirname(home.main),"Images","B2"),png);
  const basic = readContacts(driver,{home:home.dir});
  assert.equal(basic.contacts[0].photo,undefined);
  const [a,b] = readContacts(driver,{home:home.dir,rich:true}).contacts;
  assert.equal(a.birthday,"1995-03-04");
  assert.equal(b.birthday,"--02-29");
  assert.equal(a.photo?.ext,".png");
  assert.equal(b.photo?.ext,".png");
  assert.equal(a.jobTitle,"Engineer");
  assert.equal(a.department,"Research");
  assert.deepEqual(a.addresses,[{value:"1 Main St, Austin",label:"work"}]);
  assert.deepEqual(a.websites,[{value:"https://example.org",label:"work"}]);
  assert.deepEqual(a.socialProfiles,[{value:"LinkedIn · jane"}]);
  assert.deepEqual(a.relationships,[{value:"Sam",label:"sibling"}]);
  assert.equal(a.notes,"Met at a conference");
  assert.deepEqual(a.importantDates,[{value:"2020-06-21",label:"anniversary"}]);
});
