# imessage-kit

The iMessage adapter: read Messages' database (conversations, messages, attachments), run the imessage-exporter command-line tool, and turn its TXT transcripts into CSV and JSON. README.md is the reference.

Built 2026-12-18 for iMessage Analysis (`/Users/benkulka/source/imessage-analysis`: a page that looks like Messages, with a sidebar of conversations, bubbles and an Export… sheet that exports exactly the chosen conversation, everything with one contact, or everything), and for Benhäus's Contacts page, which is to sync with the Mac's Contacts and iMessage.

## Brief

- Three parts: reading chat.db, running the exporter, TXT → CSV and JSON.
- The exporter is the export engine: don't reimplement it.
- The app hands in the SQLite driver, as with sqlite-store; never import node:sqlite or better-sqlite3 outside tests.
- Names come from the app (`nameFor`), which passes macos-contacts' lookup; this package never reads Contacts.
- It only works on macOS but must build and typecheck on Windows.

## Build on the shared packages (BPM)

Depends on `@btkulka/sqlite-store`, `@btkulka/proc-kit` (`findExecutable`) and `@btkulka/macos-contacts` (the Full Disk Access helpers: imported, never copied). Packages load from `dist/`: `npm run build` here after a change, under Node 22 for the tests. macos-contacts must be built first; the root `package.json` builds it ahead of the rest.

## Icon

`icon.svg`: a speech bubble with an export arrow on the Benhäus app-icon plate in the Utilities tint, drawn by hand in the style of the other package icons. Claude Design can't be reached from Claude Code any more, so it still wants its Claude Design pass.

## State

- `src/access.ts`: `chatDbPath`, `openChatDb`, `probeAccess`.
- `src/dates.ts`, `src/typedstream.ts`: `appleDate` (and `dateMs`, the same in SQL), `decodeAttributedBody`.
- `src/chats.ts`: internal. Handles as people, chats as conversations (`groupChats`, after the exporter's dedupe), per-chat totals.
- `src/conversations.ts`, `src/messages.ts`, `src/stats.ts`, `src/attachments.ts`: `listConversations`, `messages`, `handleStats`, `attachmentFile`.
- `src/exporter.ts`: `findExporter`, `exporterVersion`, `exporterArgs`, `exportFolder`, `runExporter`, `runExporterOnChats`.
- `src/slice.ts`: `sliceChatDb`.
- `src/transcript.ts`, `src/convert.ts`: `parseTranscript`, `convertTranscripts`, `toCsv`.
- `fixtures/chat-schema.sql` (upstream's test.db at 5.0.1, tables and indexes, no triggers), `fixtures/typedstream.json` (upstream's attributedBody samples), `src/testing/fixture.ts` (the seeded database).
- Tests: 92, all passing (2026-12-18, Node 22.22.1, imessage-exporter 5.0.1).

Learned on the way:

- The exporter follows a tapback or a reply only to a 36-character guid (`clean_associated_guid` takes `get(0..36)`); the first fixture's short guids are why its tapback never printed.
- `-t` with several entries means any of them. A folder that holds an earlier export is refused (`Specified export path … contains existing "txt" export data!`, exit 1).
- Without Full Disk Access the exporter exits 1; node:sqlite says "unable to open database file", not "authorization denied".
- The exporter prints its progress on stderr and `Done!` on stdout. Its bar (`[12s] [###>  ] 12,345/33,325 (1.0k/s, ETA: 21s)`, its own count of messages) draws only in a terminal; `/usr/bin/script -q /dev/null` gives it one, keeps the exit status, and takes the tool down when it is stopped. That is how `onProgress` works. It lists a tapback that was later taken back; `messages` here doesn't.
- 5.0.1 merges chats by people, by name for named groups and through `chat_lookup`; `groupChats` follows it, except that a group and a one-to-one chat never merge here.

- **Benhäus uses it** (2026-12-18): `src/main/contactsImport.ts` calls `openChatDb` and `handleStats` to put the people written to most first in the Contacts page's Import review. It runs in Electron's main process, so a slow `handleStats` on the real database would stall the window: time it there once Benhäus has access.

Open:

- **Nothing here has read a real chat.db yet.** Nothing on the MacBook had Full Disk Access on 2026-12-18. Once Benhäus has it, run `probeAccess`, `listConversations` and a page of `messages` on the real file (203 MB) and compare with Messages: the timings, `chat_lookup`'s real columns, and whether `chat_message_join.message_date` is ever 0.
- Edit histories (`message_summary_info`) aren't read; an edited message has its current text.
- `parseTranscript`'s `iso` uses this process's time zone.
- HEIC conversion and caching are left to the app.
