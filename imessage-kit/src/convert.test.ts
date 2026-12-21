import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CSV_COLUMNS, convertTranscripts, toCsv, type ConversationEntry, type ConvertedFile } from "./convert.js";
import type { TranscriptEntry } from "./transcript.js";

test("toCsv quotes commas, quotes and line breaks, and ends every row with CRLF", () => {
  assert.equal(toCsv([["a", "b"]]), "a,b\r\n");
  assert.equal(toCsv([["plain", "with, comma", 'with "quotes"', "two\nlines", "carriage\rreturn"]]), 'plain,"with, comma","with ""quotes""","two\nlines","carriage\rreturn"\r\n');
  assert.equal(
    toCsv([
      ["x", 1],
      ["y", 2],
    ]),
    "x,1\r\ny,2\r\n",
  );
  assert.equal(toCsv([]), "");
});

test("toCsv writes nothing for null and undefined, and words for the rest", () => {
  assert.equal(toCsv([[null, undefined, "", true, false, 0, 12.5]]), ",,,true,false,0,12.5\r\n");
  // Leading and trailing spaces are part of the field and need no quotes.
  assert.equal(toCsv([[" padded ", "+15125550101", "=SUM(A1)"]]), " padded ,+15125550101,=SUM(A1)\r\n");
});

/** RFC 4180, read back: the rows of a CSV text. */
function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else field += c;
  }
  assert.equal(field, "", "the file ends with a row's CRLF");
  assert.equal(row.length, 0);
  return rows;
}

const DIRECT = `Mar 08, 2023  2:26:40 PM
+15125550101
Old SMS from before iMessage

Mar 01, 2025  6:00:00 AM (Read by you after 1 minute)
+15125550101
Hey! Are we still on for Saturday?

Mar 01, 2025  6:01:00 AM
Me
Yes, 7pm works.
Bring the speaker
attachments/1/4.png
Tapbacks:
    Loved by +15125550101
    Liked by Me

`;

const UNKNOWN = `Mar 03, 2025  7:06:40 AM
+15125550199
Unknown number says hi, with a comma, and "quotes"

`;

const GROUP = `Mar 02, 2025  3:20:00 AM
jane@example.com
Group: who is driving?

Mar 02, 2025  3:23:20 AM jane@example.com named the conversation Trip Crew 2025

`;

/** An export folder as imessage-exporter leaves it, and a folder to convert into; both removed when the test ends. */
function exported(t: { after(fn: () => void): void }, files: Record<string, string>): { txt: string; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "imessage-kit-convert-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const txt = join(dir, "export");
  mkdirSync(join(txt, "attachments", "1"), { recursive: true });
  // Nothing under attachments/ is a transcript, whatever it is called.
  writeFileSync(join(txt, "attachments", "1", "notes.txt"), DIRECT);
  writeFileSync(join(txt, "attachments", "1", "4.png"), "png");
  writeFileSync(join(txt, "export.log"), "not a transcript");
  for (const [name, text] of Object.entries(files)) writeFileSync(join(txt, name), text);
  return { txt, out: join(dir, "converted") };
}

const FILES = { "+15125550101.txt": DIRECT, "+15125550199.txt": UNKNOWN, "Trip Crew - 1.txt": GROUP, "orphaned.txt": "" };

test("csv: one file per conversation and all-messages.csv, with a byte order mark", async (t) => {
  const { txt, out } = exported(t, FILES);
  const seen: ConvertedFile[] = [];
  const result = await convertTranscripts(txt, out, { format: "csv", onFile: (f) => seen.push(f) });

  assert.deepEqual(readdirSync(out).sort(), ["+15125550101.csv", "+15125550199.csv", "Trip Crew - 1.csv", "all-messages.csv"]);
  assert.equal(result.format, "csv");
  assert.deepEqual(result.files, [
    { conversation: "+15125550101", source: join(txt, "+15125550101.txt"), path: join(out, "+15125550101.csv"), entries: 3 },
    { conversation: "+15125550199", source: join(txt, "+15125550199.txt"), path: join(out, "+15125550199.csv"), entries: 1 },
    { conversation: "Trip Crew - 1", source: join(txt, "Trip Crew - 1.txt"), path: join(out, "Trip Crew - 1.csv"), entries: 2 },
  ]);
  assert.deepEqual(seen, result.files);
  assert.deepEqual(result.all, { path: join(out, "all-messages.csv"), entries: 6 });
  // The empty orphaned.txt is left out, and said to be.
  assert.deepEqual(result.skipped, [join(txt, "orphaned.txt")]);

  const direct = readFileSync(join(out, "+15125550101.csv"), "utf8");
  assert.equal(direct.charCodeAt(0), 0xfeff);
  assert.deepEqual([...readFileSync(join(out, "+15125550101.csv")).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  const rows = readCsv(direct.slice(1));
  assert.deepEqual(rows[0], [...CSV_COLUMNS]);
  assert.equal(rows.length, 4);
  const [timestamp, iso, sender, isFromMe, kind, text, attachments, tapbacks, isReply, readBy, readAfter, edited, deleted] = rows[3];
  assert.equal(timestamp, "Mar 01, 2025  6:01:00 AM");
  assert.match(iso, /^2025-03-01T06:01:00[+-]\d{2}:\d{2}$/);
  assert.deepEqual([sender, isFromMe, kind], ["Me", "true", "message"]);
  assert.equal(text, "Yes, 7pm works.\nBring the speaker");
  assert.equal(attachments, "attachments/1/4.png");
  assert.equal(tapbacks, "Loved by +15125550101; Liked by Me");
  assert.deepEqual([isReply, readBy, readAfter, edited, deleted], ["false", "", "", "false", "false"]);
  assert.deepEqual(rows[2].slice(9, 11), ["you", "1 minute"]);

  // Commas and quotes come back as written.
  const unknown = readCsv(readFileSync(join(out, "+15125550199.csv"), "utf8").slice(1));
  assert.equal(unknown[1][5], 'Unknown number says hi, with a comma, and "quotes"');
  assert.ok(readFileSync(join(out, "+15125550199.csv"), "utf8").includes('"Unknown number says hi, with a comma, and ""quotes"""'));

  const all = readCsv(readFileSync(join(out, "all-messages.csv"), "utf8").slice(1));
  assert.deepEqual(all[0], ["conversation", ...CSV_COLUMNS]);
  assert.deepEqual(
    all.slice(1).map((row) => [row[0], row[5], row[6]]),
    [
      ["+15125550101", "message", "Old SMS from before iMessage"],
      ["+15125550101", "message", "Hey! Are we still on for Saturday?"],
      ["+15125550101", "message", "Yes, 7pm works.\nBring the speaker"],
      ["+15125550199", "message", 'Unknown number says hi, with a comma, and "quotes"'],
      ["Trip Crew - 1", "message", "Group: who is driving?"],
      ["Trip Crew - 1", "announcement", "named the conversation Trip Crew 2025"],
    ],
  );
});

test("json: an array of entries per conversation, and all of them with their conversation", async (t) => {
  const { txt, out } = exported(t, FILES);
  const result = await convertTranscripts(txt, out, { format: "json" });

  assert.deepEqual(readdirSync(out).sort(), ["+15125550101.json", "+15125550199.json", "Trip Crew - 1.json", "all-messages.json"]);
  assert.deepEqual(
    result.files.map((f) => [f.conversation, f.entries]),
    [
      ["+15125550101", 3],
      ["+15125550199", 1],
      ["Trip Crew - 1", 2],
    ],
  );
  assert.deepEqual(result.all, { path: join(out, "all-messages.json"), entries: 6 });

  const direct = JSON.parse(readFileSync(join(out, "+15125550101.json"), "utf8")) as TranscriptEntry[];
  assert.equal(direct.length, 3);
  assert.deepEqual(Object.keys(direct[0]), ["timestamp", "iso", "sender", "isFromMe", "kind", "text", "attachments", "tapbacks", "isReply", "readReceipt", "edited", "deleted"]);
  assert.deepEqual(direct[1].readReceipt, { by: "you", after: "1 minute" });
  assert.deepEqual(direct[2].attachments, [{ kind: "file", path: "attachments/1/4.png" }]);
  assert.deepEqual(direct[2].tapbacks, [
    { kind: "Loved", by: "+15125550101" },
    { kind: "Liked", by: "Me" },
  ]);

  const all = JSON.parse(readFileSync(join(out, "all-messages.json"), "utf8")) as ConversationEntry[];
  assert.deepEqual(
    all.map((e) => [e.conversation, e.kind, e.sender]),
    [
      ["+15125550101", "message", "+15125550101"],
      ["+15125550101", "message", "+15125550101"],
      ["+15125550101", "message", "Me"],
      ["+15125550199", "message", "+15125550199"],
      ["Trip Crew - 1", "message", "jane@example.com"],
      ["Trip Crew - 1", "announcement", "jane@example.com"],
    ],
  );
  assert.equal(all[3].text, 'Unknown number says hi, with a comma, and "quotes"');
  // Apart from the conversation, an entry there is the entry in its own file.
  const { conversation, ...entry } = all[2];
  assert.equal(conversation, "+15125550101");
  assert.deepEqual(entry, direct[2]);
});

test("one file: everything in the one file, named, and no file per conversation", async (t) => {
  const { txt, out } = exported(t, FILES);
  const result = await convertTranscripts(txt, out, { format: "json", perConversation: false, allName: "Jane Doe" });
  assert.deepEqual(readdirSync(out), ["Jane Doe.json"]);
  assert.deepEqual(result.all, { path: join(out, "Jane Doe.json"), entries: 6 });
  assert.ok(result.files.every((f) => f.path === result.all.path));
  const all = JSON.parse(readFileSync(result.all.path, "utf8")) as ConversationEntry[];
  assert.equal(all.length, 6);
  assert.equal(all[0].conversation, "+15125550101");
});

test("the owner's -m name is passed on to the parser", async (t) => {
  const { txt, out } = exported(t, { "Jane.txt": "Mar 01, 2025  6:01:00 AM\nBen K\nhi\n\nMar 01, 2025  6:02:00 AM\nJane\nhey\n\n" });
  await convertTranscripts(txt, out, { format: "json", me: "Ben K" });
  const entries = JSON.parse(readFileSync(join(out, "Jane.json"), "utf8")) as TranscriptEntry[];
  assert.deepEqual(
    entries.map((e) => [e.sender, e.isFromMe]),
    [
      ["Ben K", true],
      ["Jane", false],
    ],
  );
});

test("an orphaned.txt with messages in it is converted like any other", async (t) => {
  const { txt, out } = exported(t, { "orphaned.txt": UNKNOWN, "notes.txt": "just some notes\n" });
  const result = await convertTranscripts(txt, out, { format: "csv" });
  assert.deepEqual(
    result.files.map((f) => [f.conversation, f.entries]),
    [["orphaned", 1]],
  );
  // A .txt with nothing that reads as a message is left out too.
  assert.deepEqual(result.skipped, [join(txt, "notes.txt")]);
});

test("an export with no conversations still leaves a well-formed all-messages file", async (t) => {
  const { txt, out } = exported(t, { "orphaned.txt": "" });
  const json = await convertTranscripts(txt, out, { format: "json" });
  assert.deepEqual(json.files, []);
  assert.deepEqual(JSON.parse(readFileSync(json.all.path, "utf8")), []);
  const csv = await convertTranscripts(txt, out, { format: "csv" });
  assert.deepEqual(readCsv(readFileSync(csv.all.path, "utf8").slice(1)), [["conversation", ...CSV_COLUMNS]]);
});

test("a conversation called all-messages keeps a file of its own", async (t) => {
  const { txt, out } = exported(t, { "all-messages.txt": UNKNOWN });
  const result = await convertTranscripts(txt, out, { format: "json" });
  assert.equal(result.files[0].path, join(out, "all-messages (conversation).json"));
  assert.equal((JSON.parse(readFileSync(result.all.path, "utf8")) as ConversationEntry[])[0].conversation, "all-messages");
});

test("converting into the export folder itself works, and a format it doesn't write is refused", async (t) => {
  const { txt } = exported(t, FILES);
  const result = await convertTranscripts(txt, txt, { format: "csv" });
  assert.equal(result.files.length, 3);
  assert.ok(readdirSync(txt).includes("all-messages.csv"));
  await assert.rejects(() => convertTranscripts(txt, txt, { format: "html" as "csv" }), /format must be "csv" or "json"/);
  await assert.rejects(() => convertTranscripts(join(txt, "nowhere"), txt, { format: "csv" }), /ENOENT/);
});
