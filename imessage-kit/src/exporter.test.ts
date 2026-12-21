import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { basename } from "node:path";
import { test } from "node:test";
import { convertTranscripts } from "./convert.js";
import { barProgress, exportFolder, exporterArgs, exporterVersion, findExporter, runExporter, runExporterOnChats, type ExportProgress } from "./exporter.js";
import { messages } from "./messages.js";
import { CHAT, JANE_NUMBER, driver, fixture } from "./testing/fixture.js";
import { parseTranscript } from "./transcript.js";

test("exporterArgs: the least an export needs", () => {
  assert.deepEqual(exporterArgs({ format: "txt", output: "/exports/run" }), ["-f", "txt", "-o", "/exports/run", "--no-progress"]);
});

test("exporterArgs: every option in its flag", () => {
  assert.deepEqual(
    exporterArgs({
      format: "html",
      output: "/exports/run",
      attachments: "basic",
      database: "/tmp/slice.db",
      attachmentRoot: "/Users/ben/Library/Messages",
      platform: "macOS",
      start: "2024-01-01",
      end: "2025-01-01",
      me: "Ben",
      filter: [" +15125550101 ", "jane@example.com", ""],
      contacts: "/tmp/AddressBook-v22.abcddb",
      useMessageTimes: true,
      ignoreDiskWarning: true,
    }),
    [
      "-f", "html",
      "-c", "basic",
      "-p", "/tmp/slice.db",
      "-r", "/Users/ben/Library/Messages",
      "-a", "macOS",
      "-o", "/exports/run",
      "-s", "2024-01-01",
      "-e", "2025-01-01",
      "-m", "Ben",
      "-t", "+15125550101,jane@example.com",
      "-n", "/tmp/AddressBook-v22.abcddb",
      "--no-progress",
      "--use-message-times",
      "-b",
    ],
  );
  assert.deepEqual(exporterArgs({ format: "txt", output: "o", useCallerId: true }), ["-f", "txt", "-o", "o", "-i", "--no-progress"]);
});

test("exporterArgs keeps the bar only when asked", () => {
  assert.deepEqual(exporterArgs({ format: "txt", output: "o" }, { progressBar: true }), ["-f", "txt", "-o", "o"]);
});

test("barProgress reads the bar's redraws, as a terminal draws them", () => {
  assert.deepEqual(barProgress("  [0s] [\u001b[36m>                   \u001b[0m] 0/8 (0.0/s, ETA: N/A)\u001b[K"), { done: 0, total: 8 });
  assert.deepEqual(barProgress("[1m 4s] [#########>          ] 12,345/33,325 (1.0k/s, ETA: 21s)"), { done: 12345, total: 33325 });
  assert.equal(barProgress("  [1/5] Caching chats..."), null);
  assert.equal(barProgress("Done!"), null);
});

test("exporterArgs refuses what the tool would", () => {
  assert.throws(() => exporterArgs({ format: "pdf" as "txt", output: "o" }), /format/);
  assert.throws(() => exporterArgs({ format: "txt", output: "" }), /output/);
  assert.throws(() => exporterArgs({ format: "txt", output: "o", me: "Ben", useCallerId: true }), /can't both/);
  assert.throws(() => exporterArgs({ format: "txt", output: "o", start: "March 1" }), /start must be YYYY-MM-DD/);
  assert.throws(() => exporterArgs({ format: "txt", output: "o", end: "2025-3-1" }), /end must be YYYY-MM-DD/);
  assert.throws(() => exporterArgs({ format: "txt", output: "o", filter: ["Doe, Jane"] }), /comma/);
});

test("exportFolder makes a new folder every time", (t) => {
  const f = fixture(t);
  const first = exportFolder(f.file("exports"), "Jane Doe / +1 (512) 555-0101");
  const second = exportFolder(f.file("exports"), "Jane Doe / +1 (512) 555-0101");
  assert.match(basename(first), /^\d{4}-\d{2}-\d{2}-\d{6}-jane-doe-1-512-555-0101$/);
  assert.notEqual(first, second);
  assert.ok(existsSync(first) && existsSync(second));
  assert.match(basename(exportFolder(f.file("exports"))), /^\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?$/);
});

test("a tool that isn't there is an answer, not a throw", async (t) => {
  const f = fixture(t);
  const missing = await runExporter({ format: "txt", output: f.file("out") }, { bin: f.file("no-such-tool") }).done;
  assert.equal(missing.ok, false);
  assert.equal(missing.code, null);
  assert.match(missing.error ?? "", /ENOENT/);
  assert.deepEqual([missing.files, missing.bytes], [[], 0]);

  const refused = runExporter({ format: "txt", output: f.file("out"), start: "yesterday" }, { bin: f.file("no-such-tool") });
  assert.equal(refused.child, null);
  assert.match((await refused.done).error ?? "", /start must be/);
  assert.equal(await exporterVersion(f.file("no-such-tool")), null);
  assert.equal(await exporterVersion(null), null);
});

// The rest runs the real tool on the fixture.
const bin = findExporter();
const tool = { skip: bin ? false : "imessage-exporter isn't installed" };

test("the installed tool says its version", tool, async () => {
  assert.match((await exporterVersion()) ?? "", /^\d+\.\d+\.\d+$/);
});

test("an export of everything", tool, async (t) => {
  const f = fixture(t);
  const lines: string[] = [];
  const { child, done } = runExporter({ format: "txt", output: f.file("out"), database: f.path, platform: "macOS" }, { onLine: (line) => lines.push(line) });
  assert.ok(child);
  const result = await done;
  assert.deepEqual([result.ok, result.code, result.error], [true, 0, undefined]);
  // One file per conversation, merged as listConversations merges them, and the tool's catch-all.
  assert.deepEqual(result.files, ["+15125550101.txt", "+15125550199.txt", "Book Club - 3.txt", "Trip Crew - 1.txt", "orphaned.txt"]);
  assert.ok(result.bytes > 500);
  assert.ok(lines.includes("Done!"));
  assert.ok(lines.some((line) => line.startsWith("Building cache")));
});

test("progress comes from the tool's own bar, in a terminal of its own", { skip: !bin ? "imessage-exporter isn't installed" : process.platform !== "darwin" ? "script(1) is macOS's here" : false }, async (t) => {
  const f = fixture(t);
  const lines: string[] = [];
  const progress: ExportProgress[] = [];
  const result = await runExporter({ format: "txt", output: f.file("out"), database: f.path, platform: "macOS" }, { onLine: (line) => lines.push(line), onProgress: (p) => progress.push(p) }).done;
  assert.deepEqual([result.ok, result.code, result.error], [true, 0, undefined]);
  assert.ok(progress.length >= 1);
  const last = progress.at(-1)!;
  assert.ok(last.total > 0 && last.done === last.total, JSON.stringify(last));
  // The redraws aren't lines, and the terminal's control characters are gone.
  assert.ok(lines.includes("Done!"));
  assert.ok(lines.some((line) => line.startsWith("Building cache")));
  assert.ok(lines.every((line) => !barProgress(line) && !/[\x00-\x1f]/.test(line)), JSON.stringify(lines));

  // A failure in a terminal still says why, from the same one stream.
  const gone = await runExporter({ format: "txt", output: f.file("out2"), database: f.file("gone.db"), platform: "macOS" }, { onProgress: () => {} }).done;
  assert.deepEqual([gone.ok, gone.code], [false, 1]);
  assert.match(gone.error ?? "", /does not exist/);
});

test("the filter takes anyone named, and their groups with them", tool, async (t) => {
  const f = fixture(t);
  const { files } = await runExporter({ format: "txt", output: f.file("out"), database: f.path, platform: "macOS", filter: [JANE_NUMBER] }).done;
  assert.deepEqual(files, ["+15125550101.txt", "Book Club - 3.txt", "Trip Crew - 1.txt", "orphaned.txt"]);
  // Several entries are any of them, not all of them.
  const any = await runExporter({ format: "txt", output: f.file("out-any"), database: f.path, platform: "macOS", filter: ["+15125550199", "jane@example.com"] }).done;
  assert.deepEqual(any.files, ["+15125550199.txt", "Book Club - 3.txt", "Trip Crew - 1.txt", "orphaned.txt"]);
});

test("a failed run says why", tool, async (t) => {
  const f = fixture(t);
  const gone = await runExporter({ format: "txt", output: f.file("out"), database: f.file("gone.db"), platform: "macOS" }).done;
  assert.deepEqual([gone.ok, gone.code, gone.denied], [false, 1, undefined]);
  assert.match(gone.error ?? "", /does not exist/);
  assert.doesNotMatch(gone.error ?? "", /Building cache/);
  assert.deepEqual(gone.files, []);

  // A folder that already holds an export is refused by the tool itself.
  await runExporter({ format: "txt", output: f.file("twice"), database: f.path, platform: "macOS" }).done;
  const again = await runExporter({ format: "txt", output: f.file("twice"), database: f.path, platform: "macOS" }).done;
  assert.equal(again.ok, false);
  assert.match(again.error ?? "", /existing "txt" export data/);
});

test("a run can be stopped", tool, async (t) => {
  const f = fixture(t);
  const stop = new AbortController();
  stop.abort();
  const result = await runExporter({ format: "txt", output: f.file("out"), database: f.path, platform: "macOS" }, { signal: stop.signal }).done;
  assert.equal(result.ok, false);
  assert.equal(result.error, "The export was stopped.");
});

test("exactly one conversation, through a slice", tool, async (t) => {
  const f = fixture(t);
  // The slice goes to the temp folder; ours, here, so the test can see it gone.
  const temp = f.file("tmp");
  mkdirSync(temp);
  const before = process.env.TMPDIR;
  process.env.TMPDIR = temp;
  t.after(() => (before === undefined ? delete process.env.TMPDIR : (process.env.TMPDIR = before)));

  const chats = [CHAT.direct, CHAT.sms];
  const result = await runExporterOnChats(driver, chats, { format: "txt", output: f.file("out"), source: f.path }).done;
  assert.deepEqual([result.ok, result.error], [true, undefined]);
  // Her thread, and none of the groups she is in.
  assert.deepEqual(result.files, ["+15125550101.txt", "orphaned.txt"]);
  assert.deepEqual(readdirSync(temp), []);

  // The transcript says what the database says, oldest first.
  const entries = parseTranscript(readFileSync(f.file("out", "+15125550101.txt"), "utf8"));
  const rows = messages(f.db, chats).reverse();
  assert.equal(entries.length, rows.length);
  assert.deepEqual(
    entries.map((e) => [e.isFromMe, e.sender]),
    rows.map((m) => [m.isFromMe, m.sender ?? "Me"]),
  );
  assert.deepEqual(
    entries.filter((e) => !e.attachments.length).map((e) => e.text),
    rows.filter((m) => !m.attachments.length).map((m) => m.text),
  );
  assert.equal(entries.at(-1)?.attachments[0]?.path.endsWith("IMG_1234.HEIC"), true);

  const converted = await convertTranscripts(f.file("out"), f.file("csv"), { format: "csv" });
  assert.equal(converted.all.entries, rows.length);
  assert.deepEqual(converted.skipped.map((p) => basename(p)), ["orphaned.txt"]);
  assert.ok(readFileSync(converted.all.path, "utf8").includes("Bring the speaker"));
});

test("a slice that can't be cut is an answer too", async (t) => {
  const f = fixture(t);
  const result = await runExporterOnChats(driver, [CHAT.direct], { format: "txt", output: f.file("out"), source: f.file("gone.db") }).done;
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /ENOENT/);
});
