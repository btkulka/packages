# macos-photos

A read-only adapter for macOS Photos: the people in a library (the People album) with their Contacts link and face crop. README.md is the reference.

Built 2026-12-24 for Benhäus's Contacts page (Ben: "can we make sure this has a MacOS Photos adapter?"): the Mac import fills a contact's picture from Photos' face crop and puts the people most photographed forward. Ben then floated a Photos page in Benhäus usable from the PC, the phone and the Mac; that would read photos and albums through this package too.

## Brief

- The library's own `database/Photos.sqlite`, read in place, read-only. Never PhotoKit, never osascript.
- The app hands in the SQLite driver, as with sqlite-store; never import node:sqlite or better-sqlite3 outside tests.
- The Full Disk Access helpers come from `@btkulka/macos-contacts` (imported, never copied).
- Off macOS every call returns empty with a reason and never throws. It must build and typecheck on Zagreus (Windows).

## Build on the shared packages (BPM)

Depends on `@btkulka/sqlite-store` (`openDatabase` read-only, `hasColumn`, `tableSql`) and `@btkulka/macos-contacts` (`accessHint`, `isPermissionError`). Packages load from `dist/`: `npm run build` here after a change, under Node 22 for the tests.

## Icon

`icon.svg`: a face in a viewfinder on the Benhäus app-icon plate in the Utilities tint, drawn by hand in the style of macos-contacts'. It still wants its Claude Design pass.

## State

- `src/people.ts`: `readPeople`, `matchedCard`, `photosLibraryPath`, `photosDatabasePath`.
- `src/plist.ts`: `parseBplist`, `unarchive` (bplist00, NSKeyedArchiver).
- `src/testing/library.ts`: test libraries in a temp home; `JANE_CARD` is a synthetic keyed archive written by plutil.
- Tests: 11, all passing (2026-12-24, Node 22.22.1).
- **Checked on the real library** (Hermes, macOS 26.3, schema 5001, 2026-12-24): 47 ms; 2 named people, both linked to Contacts cards that exist, both with crops; 14 unnamed groups of 20 or more faces, 9 with crops.

Open:

- Photos and albums (ZASSET, ZGENERICALBUM), and the derivatives under `resources/derivatives/` for thumbnails, if the Photos page goes ahead.
- A person with no crop (some unnamed groups): crop `keyFace` from the original or a derivative in the app (HEIC needs a decoder; Electron's nativeImage reads it on a Mac).
- The system library when it isn't the default one: only `library` passes another; the choice Photos remembers is a bookmark in `com.apple.Photos`'s `IPXDefaultLibraryURLBookmark`.
