# @btkulka/macos-photos

macOS Photos, read-only: the people in a Photos library (the People album), each with their name, how many faces are theirs, the Contacts card they were named from, and the face crop People shows. It reads the library's own database, so there's no Photos permission prompt; the app that started the process needs Full Disk Access, as for [`macos-contacts`](../macos-contacts).

It works on the app's own SQLite driver, as [`sqlite-store`](../sqlite-store) does: the app hands in **node:sqlite** (`DatabaseSync`) or **better-sqlite3**. ESM and CommonJS builds. It builds and typechecks anywhere; off macOS it answers empty with a reason and never throws.

```json
"dependencies": { "@btkulka/macos-photos": "file:../packages/macos-photos" }
```

```ts
import { DatabaseSync } from "node:sqlite";
import { readPeople } from "@btkulka/macos-photos";

const { people, reason, denied } = readPeople(DatabaseSync);
if (reason) showBanner(reason);               // "Benhäus needs Full Disk Access to read Photos: …"
for (const p of people) {
  p.name;                                     // "Jane Doe"
  p.faces;                                    // 62
  p.contactId;                                // "B7D8…:ABPerson", macos-contacts' Contact.id
  p.card?.phones;                             // Photos' copy of that card's numbers
  p.crop;                                     // { bytes, ext: ".jpg" }, about 30 KB
}
```

| Option | |
|---|---|
| `library` | A library folder (`….photoslibrary`). Default `~/Pictures/Photos Library.photoslibrary` (`photosLibraryPath()`). |
| `unnamed` | Also the faces Photos groups but nobody has named (`name: ""`). |
| `minFaces` | The fewest faces someone needs to be listed. Default 1. |
| `crops` | Read the face crops. Default true. |

The named come first, then whoever has the most faces. `me` is set on the library's owner. `keyFace` says where the face People shows is: the photo's uuid, its original under `originals/` (not downloaded when iCloud's Optimize Mac Storage is on), and the face's centre and size as fractions, for an app that wants to crop it itself.

## Where the data is

`<library>/database/Photos.sqlite`, a Core Data store Photos keeps open in WAL mode. Reading it read-only beside a running Photos is safe. Checked on macOS 26.3 (library schema 5001) on 2026-12-24:

| Table | Columns |
|---|---|
| `ZPERSON` | `ZPERSONUUID`, `ZFULLNAME`, `ZDISPLAYNAME`, `ZFACECOUNT`, `ZPERSONURI` (the Contacts card's `ZUNIQUEID`), `ZCONTACTMATCHINGDICTIONARY` (a keyed archive: `first-name`, `last-name`, `phone-numbers`, `carddav-uuids`), `ZKEYFACE`, `ZISMECONFIDENCE`, `ZTYPE` (−1: not a person), `ZMERGETARGETPERSON` (merged into another: left out) |
| `ZDETECTEDFACE` | `ZPERSONFORFACE`, `ZASSETFORFACE` (`ZPERSON`, `ZASSET` before macOS 14), `ZCENTERX`, `ZCENTERY`, `ZSIZE` |
| `ZASSET` (`ZGENERICASSET` on 10.15) | `ZUUID`, `ZDIRECTORY`, `ZFILENAME` |
| `ZFACECROP` | `ZPERSON`, `ZFACE`, `ZTYPE` (1: the named person's), `ZRESOURCEDATA` (a JPEG) |

Every column is looked for before it's read, so a library from another macOS gives what it has. Most of ZPERSON's rows are face groups nobody named (3,162 rows, 2 named, in the library this was checked on).

`parseBplist` and `unarchive` read binary property lists and NSKeyedArchiver archives (dictionaries, arrays, strings, numbers, data), for anything else Photos archives.
