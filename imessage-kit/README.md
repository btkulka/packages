# @btkulka/imessage-kit

iMessage for Ben's apps, in three parts:

1. **Reading chat.db**: conversations, messages a page at a time, attachments, per-person stats.
2. **Running [imessage-exporter](https://github.com/ReagentX/imessage-exporter)**, the export engine: find it, build its arguments, run it, export exactly one conversation.
3. **TXT → CSV and JSON**: the exporter's transcripts parsed back into entries and written as CSV or JSON.

It works on the app's own SQLite driver, as [`sqlite-store`](../sqlite-store) does: the app imports **node:sqlite** (`DatabaseSync`) or **better-sqlite3** (`Database`) and hands it in. ESM and CommonJS builds. It runs only on macOS but builds and typechecks anywhere. Depends on `sqlite-store`, [`proc-kit`](../proc-kit) (finding the tool) and [`macos-contacts`](../macos-contacts) (the Full Disk Access helpers, re-exported here: `isPermissionError`, `responsibleApp`, `FULL_DISK_ACCESS_URL`).

```json
"dependencies": { "@btkulka/imessage-kit": "file:../packages/imessage-kit" }
```

```ts
import { DatabaseSync } from "node:sqlite";
import { contactIndex, readContacts } from "@btkulka/macos-contacts";
import { listConversations, messages, openChatDb, probeAccess, runExporterOnChats, exportFolder } from "@btkulka/imessage-kit";

const access = probeAccess(DatabaseSync);
if (!access.ok) showBanner(access.error, access.settingsUrl);    // "Benhäus needs Full Disk Access to read Messages: …"

const people = contactIndex(readContacts(DatabaseSync).contacts);
const db = openChatDb(DatabaseSync);
const sidebar = listConversations(db, { nameFor: (handle) => people.lookup(handle)?.name });
const page = messages(db, sidebar[0].chatIds, { limit: 50 });
const older = messages(db, sidebar[0].chatIds, { limit: 50, before: page.at(-1)?.guid });

const { done } = runExporterOnChats(DatabaseSync, sidebar[0].chatIds, { format: "txt", output: exportFolder(root, sidebar[0].displayName) });
const { ok, files, error } = await done;
```

## Access

`~/Library/Messages` is protected by macOS's privacy controls: the **app that started the process** (Benhäus, Terminal, VS Code) needs Full Disk Access, and must be reopened after it is granted. The notes are in [macos-contacts' README](../macos-contacts/README.md#access). What matters here:

- Without access, `fs.accessSync(chat.db)` fails with `EPERM`, while node:sqlite on its own says `unable to open database file`, as if the file were missing. `openChatDb` asks the file system first, so the refusal arrives as an `EPERM` that `isPermissionError` knows.
- The exporter prints ``Invalid configuration: Unable to access `…/chat.db`: Operation not permitted (os error 1)`` and `Ensure full disk access is enabled…` on stderr, exits **1** and writes nothing. `runExporter` reports that as `denied`.
- The exporter is started by this process, so it reads with the same app's grant.

### `probeAccess(driver, path?) → { ok, path, error?, denied?, app?, settingsUrl }`

For a page's setup banner; never throws. `error` is a sentence to show, `app` the app that needs the grant when it can be told, `settingsUrl` opens the Full Disk Access pane. Off macOS, with the default path, the answer is no with the reason.

### `openChatDb(driver, path?) → handle`

chat.db (default `chatDbPath()`), read-only through sqlite-store. Messages keeps writing to the file (WAL mode); a read-only connection sees what is committed. `messagesRoot(home?)` is `~/Library/Messages`.

## 1. Reading chat.db

The schema used, checked against upstream's test database at tag 5.0.1 (`imessage-database/test_data/db/test.db`, the current schema; kept without its triggers as `fixtures/chat-schema.sql`). Columns newer than the oldest databases are looked for before they are read.

| Table | Columns |
|---|---|
| `handle` | `ROWID`, `id`, `service`, `person_centric_id`: one row per address per service |
| `chat` | `ROWID`, `guid`, `style` (43 group, 45 one-to-one), `chat_identifier`, `service_name`, `display_name` |
| `chat_handle_join` | `chat_id`, `handle_id` |
| `chat_message_join` | `chat_id`, `message_id`, `message_date`, indexed on (`chat_id`, `message_date`, `message_id`) |
| `message` | `ROWID`, `guid`, `text`, `attributedBody`, `handle_id`, `date`, `is_from_me`, `service`, `associated_message_type`, `associated_message_guid`, `associated_message_emoji`, `item_type`, `group_action_type`, `other_handle`, `group_title`, `thread_originator_guid`, `date_edited`, `date_retracted` |
| `attachment`, `message_attachment_join` | `filename` (starting with `~`), `mime_type`, `transfer_name` |
| `chat_lookup` (current macOS) | `chat`, `identifier`: chats that are one thread |

**Not yet read from a real chat.db.** Nothing on the MacBook had Full Disk Access when this was written (2026-12-18), so everything here is tested on the fixture and against the real exporter's output for it. Try it on the real file before trusting the totals.

### Dates: `appleDate(v) → ms`

Messages counts from 2001-01-01 UTC, in nanoseconds on current macOS and in seconds on old databases: a value over 1e12 is nanoseconds. `appleDate` gives Unix milliseconds (0 for an unset date) and takes a bigint or a number; `APPLE_EPOCH_MS` is 978307200000. Nanosecond values are past what a JS number holds exactly, and node:sqlite refuses to read one as a number, so this package converts dates in SQL and every date it returns is already Unix ms.

### Text: `decodeAttributedBody(bytes) → string | null`

Current macOS often leaves `message.text` NULL and keeps the text in `attributedBody`, an NSAttributedString in Apple's typedstream format. The text is the first NSString in the stream: after `NSString` and the next `+` (0x2B), a length (a byte under 0x80 is the length; `0x81` then a uint16 LE; `0x82` then a uint32 LE), then that many bytes of UTF-8. Tested on upstream's typedstream samples (`fixtures/typedstream.json`). Attachments sit in the text as U+FFFC; `messages` takes those out.

### `listConversations(db, { nameFor?, includeEmpty? }) → Conversation[]`

Most recent first. Each: `{ id, chatIds, participants, isGroup, displayName, services, messageCount, fromMe, firstAt, lastAt, lastPreview }`.

- Chats are merged into conversations the way the exporter merges them (its `ChatToHandle::dedupe`, 5.0.1), so a person's iMessage chat and SMS chat are one conversation and one exported file:
  - handles with the same address or the same `person_centric_id` are one person;
  - chats tied together in `chat_lookup` are one conversation;
  - chats with the same people are one conversation, except that groups of the same people under **different names** stay apart, and an unnamed chat of those people joins the first named one.
  - One difference from the exporter: a group chat and a one-to-one chat are never merged here.
- `participants` are the other people's addresses as Messages has them (`"+15125550101"`, `"jane@example.com"`), one per person, never Ben's own.
- `nameFor(handle)` gives a name for an address; the app passes macos-contacts' lookup. This package never reads Contacts. `displayName` is the group's name, else the participants' names or addresses.
- `messageCount` and `fromMe` count only rows with `associated_message_type = 0` and `item_type = 0`: no tapbacks, no group events.
- `lastPreview` is the newest message on one line (140 characters at most); with no text it says what it is: `"Attachment: IMG_1234.HEIC"`, `"3 attachments"`.
- `id` is the conversation's lowest chat ROWID as a string. Chats nothing was said in are left out unless `includeEmpty`.
- It counts in one pass over every message, about a second on a large database: keep the answer, don't ask per keystroke.

### `messages(db, chatIds, { before?, limit?, home? }) → Message[]`

The newest `limit` (default 50) first, for a bubble view; `before` is the guid of the oldest message already shown. Each chat is read off its own index and the pages merged, so the newest page of a long conversation doesn't read the rest. Each message:

- `rowid`, `guid`, `at` (Unix ms), `isFromMe`, `sender` (the address; `null` for Ben), `text`;
- `service`: `"iMessage"`, `"SMS"` or `"RCS"` (the bubble's colour);
- `attachments`: `[{ id, name, mime, path }]`, `path` with `~` expanded, `null` when Messages kept no file;
- `tapbacks`: `[{ kind, emoji?, isFromMe, sender, at }]`, folded onto the message they react to, as they stand now: a person's new tapback replaces their old one and a removal clears it. Kinds: `loved`, `liked`, `disliked`, `laughed`, `emphasized`, `questioned`, `emoji`, `sticker` (`associated_message_type` 2000 to 2007; 3000 to 3007 take one back; 1000 is a sticker placed on a message). `associated_message_guid` is `p:<part>/<guid>` or `bp:<guid>`;
- `isReply` and `threadOriginator` (the guid the thread hangs from), `edited`, `unsent`;
- `event`, on rows that aren't bubbles (`item_type` ≠ 0): `{ kind, name?, who? }` with `renamed`, `added`, `removed`, `left`, `number-changed`, `photo-changed`, `photo-removed`, `background-changed`, `background-removed`, `kept-audio`, `shareplay`, `other`.

An edited message has its current text; the edit history (in `message_summary_info`) is not read.

### `handleStats(db) → HandleStats[]`

Per person, the most talked-to first: `{ handle, handles, directChats, directMessages, groupChats, groupMessages, firstAt, lastAt }`. `directMessages` are both ways; `groupMessages` are the ones they sent. A contacts picker ranks people with this (`handleKey(handle)` from macos-contacts matches it to a contact).

### `attachmentFile(db, id, { home? }) → { path, mime, name } | undefined`

The file behind an attachment id. Browsers can't show HEIC; on macOS `sips -s format jpeg <in> --out <out>` converts one. Converting and caching are the app's.

## 2. Running imessage-exporter

The exporter is the export engine; nothing of it is reimplemented. Version 5.0.1 from Homebrew is at `/opt/homebrew/bin/imessage-exporter`.

- `findExporter()`: on PATH, else `/opt/homebrew/bin`, `/usr/local/bin`, `~/.cargo/bin` (proc-kit's `findExecutable`). `exporterVersion()` resolves `"5.0.1"` from `-V`'s `iMessage Exporter 5.0.1`, or `null`.
- `exporterArgs(options, { progressBar? })`: pure; throws on what the tool would refuse.

| Option | Flag | |
|---|---|---|
| `format` | `-f txt\|html` | required |
| `output` | `-o` | the export folder, required. The tool refuses a folder that already holds an export, so give every run a new one: `exportFolder(root, label?)` makes `root/2026-12-18-143005-jane-doe` |
| `attachments` | `-c clone\|basic\|full\|disabled` | `clone` copies as they are, `basic` converts HEIC to JPEG, `full` also CAF and MOV; default `disabled` (transcripts name the original files) |
| `database` | `-p` | default: this Mac's chat.db |
| `attachmentRoot` | `-r` | in place of `~/Library/Messages` |
| `platform` | `-a macOS\|iOS` | |
| `start`, `end` | `-s`, `-e` | `YYYY-MM-DD`; start inclusive, end means "before this date" |
| `me` / `useCallerId` | `-m <name>` / `-i` | the name on Ben's own messages in place of "Me"; one or the other |
| `filter` | `-t a,b` | names, numbers or emails. Every conversation with **any one** of them is exported, group chats included |
| `contacts` | `-n` | a Contacts store for names; found automatically otherwise |
| `useMessageTimes` | `--use-message-times` | |
| `ignoreDiskWarning` | `-b` | skip the disk-space check |

`--no-progress` is passed unless `progressBar` asks for the bar, which `runExporter` does only when it runs the tool in a terminal (below).

### `runExporter(options, { onLine?, onProgress?, signal?, bin? }) → { child, done }`

`done` resolves `{ ok, code, error?, denied?, files, bytes }` and never rejects. `ok` needs a clean exit **and** the tool's `Done!`. `files` are the transcripts by name, `bytes` the size of everything in the folder. `onLine` gets every line: progress on stderr (`Building cache...`, `[1/5] Caching chats...`, `Exporting to <dir> as txt...`), then `Estimated export size: 32.80 KB` and `Done!` on stdout. `child` is `null` when the tool isn't installed or the options were refused.

`onProgress({ done, total })` is the tool's own count of messages written, from its progress bar. The bar only draws when stderr is a terminal, so with `onProgress` the tool runs under `/usr/bin/script -q /dev/null` in a terminal of its own. The bar's redraws go to `onProgress`, not `onLine`, and the terminal's colour codes and backspaces are taken out of the lines. Through `script` stdout and stderr arrive as one stream, and every line that isn't progress or `Done!` counts as a complaint. The exit status is the tool's, and stopping `script` stops the tool. Off macOS it runs as before and `onProgress` isn't called. It's called from the first redraw at `0/N`, after the caching, which has only its lines. `barProgress(line)` is the parser on its own.

Output: one file per conversation, named for the contact or number (`+15125550101.txt`); a group is `<name> - <id>.txt`, where the id is the tool's own number for the conversation, not a chat ROWID; `orphaned.txt`; an `attachments/` folder when copying.

### `runExporterOnChats(driver, chatIds, options, run?) → { child, done }`

Exactly one conversation. `-t` can't do it, because it brings that person's group chats along. This cuts a small copy of chat.db that holds only those chats, runs the exporter on it (`-p <slice> -a macOS -r ~/Library/Messages`; attachments still resolve, since the slice keeps their `~/Library/Messages/Attachments` paths), and deletes the slice afterwards. `options` are `ExporterOptions` without `database`, `platform` and `filter`, plus `source` (default: this Mac's chat.db).

### `sliceChatDb(driver, src, dest, chatIds) → { path, chats, messages, attachments }`

The slice itself, for a caller that wants to keep it.

- Every table's CREATE statement and its indexes are copied, and **none of the triggers**: Messages' triggers call functions only Messages defines (`after_delete_message_plugin`), so any write elsewhere would fail.
- `handle`, `kvtable` and `_SqliteDatabaseProperties` are copied whole; `chat`, `chat_handle_join`, `chat_message_join`, `message`, `message_attachment_join`, `attachment` (and `chat_recoverable_message_join`, `recoverable_message_part`, `chat_lookup`) only for those chats; every other table is left empty.
- The source is opened read-only and never ATTACHed. Rows cross through the driver with integers as bigints, so nanosecond dates arrive exact.
- `dest` must not exist.

## 3. TXT → CSV and JSON

The exporter writes only txt and html.

### `parseTranscript(text, { me? }) → TranscriptEntry[]`

Each entry: `{ timestamp, iso, sender, isFromMe, kind, text, attachments, tapbacks, isReply, readReceipt, edited, deleted }`.

- `timestamp` is as written (`"Mar 01, 2025  6:00:00 AM"`: chrono's `%b %d, %Y %l:%M:%S %p`, local time, the hour space-padded). `iso` is the same instant with the local offset (`2025-03-01T06:00:00-06:00`), worked out in **this process's time zone**: right when the conversion runs on the machine that ran the export.
- `kind` is `message` or `announcement` (`named the conversation X`, `added X to the conversation.`, `left the conversation.` and the rest; most end with a period).
- `attachments`: `{ kind: "file" | "sticker" | "missing", path, from?, transcription? }`. `tapbacks`: `{ kind, by }`. `readReceipt`: `{ by, after } | null`.
- `me` is the name the exporter wrote for Ben: `"Me"` by default, or the `-m` name. Without `-m` he is `Me` as a sender and in tapbacks, `You` in announcements and `you` in read receipts.

The grammar is 5.0.1's (`imessage-exporter/src/exporters/txt/templates`), tested against the expected strings in upstream's `exporters/txt/tests/*.rs` and the real tool's output on the fixture:

- A message is `{timestamp}[ (Read by {who} after {time})]`, the sender, the body lines, then `This message responded to an earlier message.` on a reply, and a blank line.
- Body lines: text; an attachment's path (the original absolute path by default, `attachments/<chat>/<n>.<ext>` with `-c clone|basic|full`) or `Attachment missing!`, with `Transcription: …` under audio; `Sticker from {who}: {path}`; `This message was deleted from the conversation!`; an edit history (a `{timestamp} {text}` row, then `Edited {diff} later: {text}` rows); `{who} unsent this message part…!`; `Tapbacks:` and its lines indented four spaces.
- A reply is printed twice: indented under its parent, and at its own time with the "responded" line. The indented copies are skipped.
- A new entry is an unindented line that begins with a timestamp. Blank lines don't separate entries.

Edit histories and sticker lines are tested from upstream's templates only: the fixture can't make the blobs behind them.

### `convertTranscripts(txtDir, outDir, { format, me?, onFile?, perConversation?, allName? }) → Promise<{ format, files, all, skipped }>`

One file per conversation plus `all-messages.csv` or `all-messages.json`, where each row also says its conversation. CSV follows RFC 4180 (commas, quotes and line breaks quoted, CRLF row ends) with a UTF-8 byte order mark so Excel reads it; columns are `CSV_COLUMNS`. `toCsv(rows)` is the writer on its own. An empty `orphaned.txt` is skipped and listed in `skipped`. `perConversation: false` writes only the one file, and `allName` names it (`"Jane Doe"` gives `Jane Doe.json`). Cells are not guarded against Excel's formulas: a message that starts with `=` is written as it was sent.

## Tests

`npm test`, on `node:test` with node:sqlite, so under Node 22 (`~/.nvm/versions/node/v22.22.1` on the MacBook, whose default is 20). 88 tests.

The fixture (`src/testing/fixture.ts`) is upstream's test.db schema seeded with: a one-to-one iMessage chat and an SMS chat with the same number; a named group, an unnamed chat of the same people and a second named group; a message with several lines; one whose text is only in `attributedBody`; a thread reply; tapbacks added, replaced and taken back; an edited and an unsent message; attachments; a rename, an add and a leave; an unknown number whose text has commas and quotes. Guids are 36 characters, because the exporter only follows a tapback or a reply to a guid of that length. The tests that run the real tool are skipped when it isn't installed.
