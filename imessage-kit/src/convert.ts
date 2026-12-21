// TXT transcripts → CSV or JSON. imessage-exporter writes only txt and html; this turns a txt
// export into one file per conversation plus all-messages.csv / all-messages.json with everything.
//
// CSV follows RFC 4180 (a field with a comma, a quote or a line break is quoted, quotes doubled,
// rows end in CRLF) and starts with a UTF-8 byte order mark, which is what makes Excel read it as
// UTF-8. Nothing is done about cells Excel would take for a formula (a message that starts with
// "=" or a sender that is "+15125550101"): the file says what the transcript said.

import { mkdir, open, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseTranscript, type TranscriptEntry } from "./transcript.js";

export type TranscriptFormat = "csv" | "json";

export interface ConvertTranscriptsOptions {
  format: TranscriptFormat;
  /** The name the exporter wrote for the owner's own messages: "Me", or the `-m` name. Default "Me". */
  me?: string;
  /** Called as each conversation's file is written, for progress. */
  onFile?: (file: ConvertedFile) => void;
  /** Write each conversation's own file as well as the one with them all. Default true; false leaves only the one file. */
  perConversation?: boolean;
  /** The one file with everything, without its extension. Default "all-messages". */
  allName?: string;
}

export interface ConvertedFile {
  /** The conversation, as the exporter named its transcript: "+15125550101", "Trip Crew - 3". */
  conversation: string;
  /** The transcript it was read from. */
  source: string;
  /** The file written; with `perConversation: false`, the one file its entries went into. */
  path: string;
  /** Messages and announcements in it. */
  entries: number;
}

export interface ConvertTranscriptsResult {
  format: TranscriptFormat;
  /** One per conversation, in name order. */
  files: ConvertedFile[];
  /** all-messages.csv or all-messages.json: every conversation's entries, each saying which conversation it is from. */
  all: { path: string; entries: number };
  /** Transcripts left out: an empty orphaned.txt, or a file with nothing in it that reads as a message. */
  skipped: string[];
}

/** An entry in all-messages.json: the transcript's entry and the conversation it came from. */
export type ConversationEntry = TranscriptEntry & { conversation: string };

const BOM = "\uFEFF";
const ALL = "all-messages";

/** The columns of a conversation's CSV; all-messages.csv has `conversation` in front. */
export const CSV_COLUMNS = ["timestamp", "iso", "sender", "is_from_me", "kind", "text", "attachments", "tapbacks", "is_reply", "read_by", "read_after", "edited", "deleted"] as const;

function cell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Rows as RFC 4180 CSV: fields with a comma, a quote or a line break quoted, quotes doubled,
 * every row ended with CRLF. `null` and `undefined` are empty; anything else is its `String()`.
 * No byte order mark: the file's writer puts that first.
 */
export function toCsv(rows: readonly (readonly unknown[])[]): string {
  return rows.map((row) => `${row.map(cell).join(",")}\r\n`).join("");
}

/** One entry as a CSV row, in `CSV_COLUMNS` order. Attachments are their paths and tapbacks "Loved by Jane", each joined with "; ". */
function csvRow(e: TranscriptEntry): unknown[] {
  return [
    e.timestamp,
    e.iso,
    e.sender,
    e.isFromMe,
    e.kind,
    e.text,
    e.attachments.map((a) => (a.kind === "missing" ? "(missing)" : a.path)).join("; "),
    e.tapbacks.map((t) => `${t.kind} by ${t.by}`).join("; "),
    e.isReply,
    e.readReceipt?.by ?? "",
    e.readReceipt?.after ?? "",
    e.edited,
    e.deleted,
  ];
}

/**
 * Convert every transcript in `txtDir` (an imessage-exporter `-f txt` export) into `outDir`:
 * `<conversation>.csv` or `.json` for each, and `all-messages.csv` / `.json` with them all, in
 * conversation-name order. Only the folder's own `.txt` files are read, never `attachments/`.
 * An empty `orphaned.txt` is skipped, as is any transcript with no entries.
 *
 * A JSON file is an array of entries as `parseTranscript` gives them; in all-messages.json each
 * also has `conversation`. Attachment paths stay as written, relative to the export folder.
 *
 * ```ts
 * const { files, all } = await convertTranscripts(exportDir, join(exportDir, "csv"), { format: "csv", me: "Me" });
 * ```
 */
export async function convertTranscripts(txtDir: string, outDir: string, options: ConvertTranscriptsOptions): Promise<ConvertTranscriptsResult> {
  const { format, me, onFile, perConversation = true } = options;
  const allName = options.allName || ALL;
  if (format !== "csv" && format !== "json") throw new Error(`convertTranscripts: format must be "csv" or "json", got ${JSON.stringify(format)}`);
  const names = (await readdir(txtDir, { withFileTypes: true }))
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith(".txt"))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));

  await mkdir(outDir, { recursive: true });
  const result: ConvertTranscriptsResult = { format, files: [], all: { path: join(outDir, `${allName}.${format}`), entries: 0 }, skipped: [] };
  // Written a conversation at a time, so a whole history never sits in memory twice.
  const all = await open(result.all.path, "w");
  try {
    await all.write(format === "csv" ? BOM + toCsv([["conversation", ...CSV_COLUMNS]]) : "[");
    for (const name of names) {
      const source = join(txtDir, name);
      const entries = (await stat(source)).size ? parseTranscript(await readFile(source, "utf8"), { me }) : [];
      if (!entries.length) {
        result.skipped.push(source);
        continue;
      }
      const conversation = name.slice(0, -".txt".length);
      // A conversation that happens to be called all-messages keeps its own file.
      const path = perConversation ? join(outDir, `${conversation === allName ? `${allName} (conversation)` : conversation}.${format}`) : result.all.path;
      if (format === "csv") {
        if (perConversation) await writeFile(path, BOM + toCsv([[...CSV_COLUMNS], ...entries.map(csvRow)]));
        await all.write(toCsv(entries.map((e) => [conversation, ...csvRow(e)])));
      } else {
        if (perConversation) await writeFile(path, `${JSON.stringify(entries, null, 2)}\n`);
        const rows = entries.map((e): ConversationEntry => ({ conversation, ...e }));
        await all.write(rows.map((row, i) => `${result.all.entries + i ? "," : ""}\n  ${JSON.stringify(row)}`).join(""));
      }
      const file: ConvertedFile = { conversation, source, path, entries: entries.length };
      result.files.push(file);
      result.all.entries += entries.length;
      onFile?.(file);
    }
    if (format === "json") await all.write(result.all.entries ? "\n]\n" : "]\n");
  } finally {
    await all.close();
  }
  return result;
}
