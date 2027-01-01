import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { photosDatabasePath } from "./open.js";
import { matchedCard, readPeople } from "./people.js";
import { JANE_CARD, driver, fakeHome, jpeg, writeLibrary, type Library } from "./testing/library.js";

const LIBRARY: Library = {
  people: [
    { pk: 1, uuid: "P-JANE", full: "Jane Doe", display: "Jane", faces: 62, uri: "A1:ABPerson", keyFace: 10, matching: JANE_CARD },
    { pk: 2, uuid: "P-ME", full: "Ben Kulka", display: "Ben", faces: 1312, uri: "B2:ABPerson", keyFace: 11, me: 1 },
    // Named only by the short name; no card, no crop.
    { pk: 3, uuid: "P-SAM", display: "Sam", faces: 4 },
    // Merged into Jane, and a group Photos was told isn't a person: both left out.
    { pk: 4, uuid: "P-OLD", full: "Jane D", faces: 3, merged: 1 },
    { pk: 5, uuid: "P-NOT", full: "Statue", faces: 9, type: -1 },
    // Nobody has named these.
    { pk: 6, uuid: "P-U1", faces: 40, keyFace: 12 },
    { pk: 7, uuid: "P-U2", faces: 2 },
  ],
  faces: [
    { pk: 10, person: 1, asset: 100, x: 0.6, y: 0.5, size: 0.08 },
    { pk: 11, person: 2, asset: 101 },
    { pk: 12, person: 6, asset: 100 },
  ],
  assets: [
    { pk: 100, uuid: "A-100", dir: "F", file: "A-100.heic" },
    { pk: 101, uuid: "A-101" },
  ],
  crops: [
    { person: 1, face: 99, type: 5, data: jpeg(1) },
    { person: 1, face: 10, type: 1, data: jpeg(2) },
    { person: 2, type: 1, data: jpeg(3) },
    { person: 6, face: 12, data: jpeg(4) },
    { person: 3, data: Buffer.from("not an image") },
  ],
};

test("readPeople lists the named people, the most photographed first, with their card, crop and key face", (t) => {
  const home = fakeHome(t);
  writeLibrary(home.library, LIBRARY);
  const r = readPeople(driver, { home: home.dir });
  assert.equal(r.reason, undefined);
  assert.equal(r.path, photosDatabasePath(home.library));
  assert.deepEqual(r.people.map((p) => p.uuid), ["P-ME", "P-JANE", "P-SAM"]);
  const [me, jane, sam] = r.people;
  assert.equal(me.me, true);
  assert.equal(me.contactId, "B2:ABPerson");
  assert.deepEqual(me.keyFace, { asset: "A-101", x: 0.5, y: 0.5, size: 0.1 });
  assert.deepEqual(jane, {
    uuid: "P-JANE",
    name: "Jane Doe",
    fullName: "Jane Doe",
    displayName: "Jane",
    faces: 62,
    contactId: "A1:ABPerson",
    card: { firstName: "Jane", lastName: "Doé", phones: ["+15125550101"], emails: [] },
    // The key face's crop, over the one made for the name and a suggestion's.
    crop: { bytes: new Uint8Array(jpeg(2)), ext: ".jpg" },
    keyFace: { asset: "A-100", original: join(home.library, "originals", "F", "A-100.heic"), x: 0.6, y: 0.5, size: 0.08 },
  });
  assert.equal(sam.name, "Sam");
  assert.equal(sam.crop, undefined);
});

test("unnamed adds the faces nobody has named, after the named, from minFaces up", (t) => {
  const home = fakeHome(t);
  writeLibrary(home.library, LIBRARY);
  const r = readPeople(driver, { home: home.dir, unnamed: true, minFaces: 5 });
  assert.deepEqual(r.people.map((p) => [p.uuid, p.name]), [["P-ME", "Ben Kulka"], ["P-JANE", "Jane Doe"], ["P-U1", ""]]);
  assert.deepEqual(r.people[2].crop?.bytes, new Uint8Array(jpeg(4)));
});

test("crops: false leaves the images out", (t) => {
  const home = fakeHome(t);
  writeLibrary(home.library, LIBRARY);
  assert.ok(readPeople(driver, { home: home.dir, crops: false }).people.every((p) => !p.crop));
});

test("a library from macOS 10.15 (ZGENERICASSET, a face's ZPERSON and ZASSET) reads the same", (t) => {
  const home = fakeHome(t);
  writeLibrary(home.library, LIBRARY, true);
  const jane = readPeople(driver, { home: home.dir }).people.find((p) => p.uuid === "P-JANE");
  assert.equal(jane?.keyFace?.asset, "A-100");
});

test("another library is read from where it's given", (t) => {
  const home = fakeHome(t);
  const library = join(home.dir, "Volumes", "Photos", "Old.photoslibrary");
  writeLibrary(library, { people: [{ pk: 1, uuid: "P", full: "Jane Doe", faces: 1 }] });
  assert.deepEqual(readPeople(driver, { library }).people.map((p) => p.name), ["Jane Doe"]);
});

test("nothing to read gives a reason, never a throw", (t) => {
  assert.match(readPeople(driver, { platform: "win32" }).reason ?? "", /macOS's own library; this is win32/);
  const home = fakeHome(t);
  assert.match(readPeople(driver, { home: home.dir }).reason ?? "", /^No Photos library at /);
  writeLibrary(home.library, { people: [] });
  assert.deepEqual(readPeople(driver, { home: home.dir }), { people: [], path: photosDatabasePath(home.library) });
});

test("a refused library says the app needs Full Disk Access", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const home = fakeHome(t);
  const path = writeLibrary(home.library, { people: [] });
  chmodSync(path, 0o000);
  let r;
  try {
    r = readPeople(driver, { home: home.dir });
  } finally {
    chmodSync(path, 0o644);
  }
  assert.equal(r.denied, true);
  assert.match(r.reason ?? "", /needs Full Disk Access to read Photos/);
});

test("matchedCard reads Photos' copy of a card, and nothing from what isn't one", () => {
  assert.deepEqual(matchedCard(JANE_CARD), { firstName: "Jane", lastName: "Doé", phones: ["+15125550101"], emails: [] });
  assert.equal(matchedCard(Buffer.from("x")), undefined);
  assert.equal(matchedCard(null), undefined);
});
