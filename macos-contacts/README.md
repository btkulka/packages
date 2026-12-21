# @btkulka/macos-contacts

macOS Contacts, read-only: list the contacts on this Mac, put a name on a phone number or an email, and let someone pick a person. It reads Contacts' own files, so there is no permission prompt of its own and nothing to sign; the app that started the process needs Full Disk Access (below).

It works on the app's own SQLite driver, as [`sqlite-store`](../sqlite-store) does: the app imports **node:sqlite** (`DatabaseSync`) or **better-sqlite3** (`Database`) and hands it in. ESM and CommonJS builds. It builds and typechecks anywhere; off macOS every call answers empty with a reason and never throws.

```json
"dependencies": { "@btkulka/macos-contacts": "file:../packages/macos-contacts" }
```

```ts
import { DatabaseSync } from "node:sqlite";
import { contactIndex, readContacts } from "@btkulka/macos-contacts";

const { contacts, sources, reason } = readContacts(DatabaseSync);
if (reason) showBanner(reason);                 // "Benhäus needs Full Disk Access to read Contacts: …"

const people = contactIndex(contacts);
people.lookup("+15125550101")?.name;            // "Jane Doe", however Contacts wrote the number
people.all;                                     // everyone, one entry per person, by name
```

## Where the data is

Contacts keeps Core Data SQLite stores:

- `~/Library/Application Support/AddressBook/AddressBook-v22.abcddb`
- one per account (iCloud, Google, Exchange) at `~/Library/Application Support/AddressBook/Sources/<UUID>/AddressBook-v22.abcddb`

Every one is read. The tables used:

| Table | Columns |
|---|---|
| `ZABCDRECORD` | `Z_PK`, `ZUNIQUEID`, `ZFIRSTNAME`, `ZLASTNAME`, `ZNICKNAME`, `ZORGANIZATION` |
| `ZABCDPHONENUMBER` | `ZOWNER` → `ZABCDRECORD.Z_PK`, `ZFULLNUMBER`, `ZLABEL`, `ZORDERINGINDEX` |
| `ZABCDEMAILADDRESS` | `ZOWNER`, `ZADDRESS`, `ZADDRESSNORMALIZED`, `ZORDERINGINDEX` |

**Not yet checked against a real store.** The folder is privacy-protected and nothing on this Mac had Full Disk Access when this was written (2026-12-18), so the names above come from what is known of the format and the tests build their own store with these tables. Every column except `Z_PK` and `ZOWNER` is looked for before it is read (`hasColumn`), so a store that lacks one gives what it has instead of failing. Once an app has access, compare `sources` and a few contacts with the Contacts app and correct this table.

`ZABCDRECORD` also holds rows that are not people (groups). A row with no name, no organization, no phone and no email is left out.

The optional `readContacts(driver, { rich: true })` import reads birthdays (including dates without a year), other named dates, organization, department, job title, name variants, email labels, postal addresses, websites, social profiles, relationships, plain-text notes and local contact photos. Photos are matched to the record using supported inline image data or local image references, with support for JPEG, PNG, GIF and WebP. Unknown formats and unavailable fields are omitted. The basic reader remains lightweight for contact resolution in Messages. Rich fields are covered by synthetic schema fixtures and still require a live preview on the user's Mac.

## Access

The AddressBook folder is protected by macOS's privacy controls (TCC). The grant belongs to the **app at the top of the launch chain**, not to the process that opens the file: a server Benhäus started reads with Benhäus's grant, a script in VS Code's terminal with VS Code's. Turn it on in System Settings › Privacy & Security › Full Disk Access, then quit and reopen that app (macOS applies a new grant only to an app started after it).

Without it, as seen on macOS 26:

- listing the folder fails with `EPERM: operation not permitted`;
- `fs.statSync` on a file inside still works, but `fs.accessSync` and `fs.openSync` fail with `EPERM`;
- node:sqlite says `unable to open database file` (errcode 14), which reads like a missing file. So check with `fs.accessSync(path, R_OK)` before opening, as `readContacts` does. The `sqlite3` command and better-sqlite3 can say `authorization denied` instead.

The helpers, shared with [`imessage-kit`](../imessage-kit), which imports them rather than keeping a copy:

| | |
|---|---|
| `isPermissionError(e)` | Whether an error (or a line of output) is the system refusing access: `EPERM`, `EACCES`, SQLite's `authorization denied` from either driver, or the words "Operation not permitted". |
| `responsibleApp(env?)` | The app that needs the grant, by the name System Settings lists: from `TERM_PROGRAM` (`vscode` → Visual Studio Code, `Apple_Terminal` → Terminal, `iTerm.app` → iTerm), else Benhäus for anything it launched (its bundle id in `__CFBundleIdentifier`, or `BENHAUS_TOOL_TOKEN`), else `undefined`. |
| `FULL_DISK_ACCESS_URL` | `x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles`: opens that pane (`open <url>`, Electron's `shell.openExternal`). |
| `accessHint(what, env?)` | The sentence for a banner: "Benhäus needs Full Disk Access to read Contacts: turn it on in …, then quit and reopen it." |

## API

### `contactsDatabases(home?) → string[]`

The store paths: the main one, then each account's in folder order. Empty off macOS (unless a `home` is given to look in), where there is no address book, and when macOS refuses the listing; `readContacts` says which.

### `readContacts(driver, { paths?, home?, platform? }) → { contacts, sources, reason? }`

Every contact in every store, each store opened read-only through sqlite-store.

- `sources`: `{ path, count, error?, denied? }` per store. One account that can't be read doesn't hide the others; `denied` marks a refusal by the system.
- `reason`: why there is nothing, when that isn't simply an empty address book: not macOS, no store found, or no access (the `accessHint` sentence).
- `paths` reads those files instead of looking, on any platform (a copied store).
- The same record in two stores (one `ZUNIQUEID`) is listed once. The same person kept as separate records in two accounts stays two contacts here; `contactIndex` merges those.

### `Contact`

```ts
{
  id: string;             // ZUNIQUEID
  name: string;           // "first last", else the nickname, else the organization, else ""
  firstName: string; lastName: string; nickname: string; organization: string;
  phones: { number: string; label: string; key: string }[];   // label: "mobile", "home", a custom one, or ""
  emails: { address: string; key: string }[];
}
```

### `handleKey(handle) → string`

The matching key for an iMessage handle, a phone number in any format, or an email.

- Phones: digits only, the leading 1 dropped from a US 11-digit number, then the last 10 digits. `"+15125550101"`, `"(512) 555-0101"` and `"512.555.0101"` all give `"5125550101"`. An extension (`x204`, `ext. 9`) is dropped first.
- Short codes (under 7 digits) stay as they are: `"22000"`.
- Emails: trimmed and lowercased. `"Jane@Example.com "` gives `"jane@example.com"`.
- Anything else (`"AMAZON"`, a business chat id) is trimmed and lowercased, so it still matches itself.

Matching on the last 10 digits means two numbers in different countries with the same last 10 digits would meet; and a number written in its national form matches its international form only where the national number is 10 digits (US, UK mobiles), not everywhere (Australia's are 9).

### `contactIndex(contacts) → { lookup(handle), all }`

`lookup` gives the person a handle belongs to, or `undefined`. Records that share a phone number or an email merge into one person, through any chain of shared keys: they keep the first record's `id`, the fullest name (first and last over one of them, over a nickname, over an organization), and every number and address once, with the first record's label. `all` is everyone, merged, by name ignoring case, people with no name last.

## Tests

`npm test`, on `node:test` with node:sqlite, so under Node 22 (`~/.nvm/versions/node/v22.22.1` on the MacBook, whose default is 20). The tests build their stores in a temp home folder (`src/testing/stores.ts`): `handleKey`'s examples, merging across accounts, a missing `Sources` folder, one account failing while the others read, a store missing columns, permission errors (a file and a folder taken away with `chmod`), and the answers off macOS.
