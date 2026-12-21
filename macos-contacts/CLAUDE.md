# macos-contacts

A read-only adapter for macOS Contacts: list Ben's contacts, put names on phone numbers and emails, let him pick a person. README.md is the reference.

Built 2026-12-18 for iMessage Analysis (`/Users/benkulka/source/imessage-analysis`: pick a contact and export their whole iMessage history, names in its Messages-style sidebar), and for Benhäus's Contacts page, which is to sync with the Mac's Contacts and iMessage.

## Brief

- Contacts' Core Data stores (`AddressBook-v22.abcddb`, the main one and each account's under `Sources/<UUID>/`), every one read and merged.
- The app hands in the SQLite driver, as with sqlite-store; never import node:sqlite or better-sqlite3 outside tests.
- The Full Disk Access helpers (`isPermissionError`, `responsibleApp`, `FULL_DISK_ACCESS_URL`) live here and `@btkulka/imessage-kit` imports them instead of keeping a copy.
- Off macOS every call returns empty with a reason and never throws. It must build and typecheck on Zagreus (Windows).

## Build on the shared packages (BPM)

Depends on `@btkulka/sqlite-store` (`openDatabase` read-only, `hasColumn`, `tableSql`). Keep it free of app paths and settings. Packages load from `dist/`: `npm run build` here after a change, under Node 22 for the tests.

## Icon

`icon.svg`: an address card on the Benhäus app-icon plate in the Utilities tint, drawn by hand in the style of the other package icons. Claude Design can't be reached from Claude Code any more (its tools answer that it now lives in claude.ai), so it still wants its Claude Design pass.

## State

- `src/access.ts`: the Full Disk Access helpers and `accessHint`.
- `src/handle.ts`: `handleKey`.
- `src/read.ts`: `contactsDatabases`, `readContacts`, the `Contact` shapes.
- `src/people.ts`: `contactIndex` (union-find over shared keys).
- `src/testing/stores.ts`: test stores in a temp home folder.
- Tests: 29, all passing (2026-12-18, Node 22.22.1).

- **Benhäus uses it** (2026-12-18): `src/main/contactsImport.ts` reads the address book for the Contacts page's Import (`readContacts`, `handleKey`, `FULL_DISK_ACCESS_URL`). It merges cards itself (`mergeSame` in Benhäus's `src/shared/contactsImport.ts`) instead of using `contactIndex`, because for an import a shared number must not make two people one: `contactIndex` merges through any shared key, which is right for naming a handle and wrong for Mom and Dad on the house's number.

Open:

- **The schema is unconfirmed on a real store.** Nothing on the MacBook had Full Disk Access on 2026-12-18 (Benhäus included: `readContacts` answered with the access reason). Once it does, compare a real store's tables and a few contacts with the Contacts app, then fix README's table and this note.
- Photos: find out whether thumbnails are in the store (`ZTHUMBNAILIMAGEDATA`?) or in `Images/` beside it before exposing them.
- Seen on macOS 26 without access: `stat` works, `access`/`open` give EPERM, node:sqlite says "unable to open database file" (errcode 14), not "authorization denied". Hence the `accessSync` before every open.
