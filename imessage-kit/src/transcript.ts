// Reading imessage-exporter's TXT transcripts back into entries.
//
// The grammar is 5.0.1's (imessage-exporter/src/exporters/txt/templates). A message is
//
//   {timestamp}[ (Read by {who} after {time})]
//   {sender}
//   {body lines}
//   [This message responded to an earlier message.]
//   <blank>
//
// and an announcement is one line, `{timestamp} {who} {action}`, then a blank line. The timestamp
// is chrono's "%b %d, %Y %l:%M:%S %p" in the exporter's local time, the hour space-padded:
// "Mar 01, 2025  6:00:00 AM".
//
// Blank lines don't separate entries (message text and the end of a tapbacks block have them),
// so an entry starts where a line that follows a blank line is a timestamp alone with a sender
// under it, or a timestamp with an announcement after it. Inside a body, a line that begins with
// a timestamp is the first row of an edit history. Replies are printed twice: indented four
// spaces under the message they answer, and again at their own time with the "responded" line.
// The indented copies are skipped.

export interface TranscriptAttachment {
  /** A file, a sticker, or a file the exporter had no name for ("Attachment missing!"). */
  kind: "file" | "sticker" | "missing";
  /** As written: relative to the export folder when the exporter copied files (`attachments/12/345.jpeg`), else where Messages keeps it. "" when missing. */
  path: string;
  /** Who sent the sticker. */
  from?: string;
  /** An audio message's transcription. */
  transcription?: string;
}

export interface TranscriptTapback {
  /** "Loved", "Liked", "Disliked", "Laughed", "Emphasized", "Questioned", the emoji itself, or "Sticker". */
  kind: string;
  by: string;
}

export interface TranscriptReadReceipt {
  /** "you" (or the `-m` name) on a message received, "them" on one sent. */
  by: string;
  /** "1 hour, 49 seconds". */
  after: string;
}

export interface TranscriptEntry {
  /** As written: "Mar 01, 2025  6:00:00 AM". "" for an announcement the exporter couldn't format. */
  timestamp: string;
  /** The same instant as local time with its offset: "2025-03-01T06:00:00-06:00". */
  iso: string;
  /** The name the exporter gave the sender: a contact's name, a number or email, "Me". On an announcement, who did it ("You" for the owner). */
  sender: string;
  isFromMe: boolean;
  kind: "message" | "announcement";
  /** The message's text, or what the announcement says happened ("named the conversation Trip Crew"). An edited message has its latest text. */
  text: string;
  attachments: TranscriptAttachment[];
  tapbacks: TranscriptTapback[];
  /** The message answered an earlier one in a thread. */
  isReply: boolean;
  readReceipt: TranscriptReadReceipt | null;
  edited: boolean;
  /** The message was deleted from the conversation (and is still in the database). */
  deleted: boolean;
}

export interface ParseTranscriptOptions {
  /** The name the exporter wrote for the owner's own messages: "Me", or the `-m` name. Default "Me". */
  me?: string;
}

const TIMESTAMP = "[A-Z][a-z]{2} \\d{2}, \\d{4} [ 1]\\d:\\d{2}:\\d{2} [AP]M";
/** A message's first line: the timestamp alone, or with its read receipt. */
const HEADER = new RegExp(`^(${TIMESTAMP})(?: \\(Read by (.+) after (.+)\\))?$`);
/** A timestamp with something after it: an announcement at an entry's start, an edit history's first row inside a body. */
const STAMPED = new RegExp(`^(${TIMESTAMP}) (.*)$`);
const TIMESTAMP_PARTS = /^([A-Z][a-z]{2}) (\d{2}), (\d{4}) ([ 1]\d):(\d{2}):(\d{2}) ([AP]M)$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Everything announcement.txt can say after `{timestamp} {who} `, the photo and background removals before "removed {someone}". */
const ACTION = new RegExp(
  "^(.+?) (" +
    [
      "kept an audio message\\.",
      "unsent a message!",
      "named the conversation .*",
      "left the conversation\\.",
      "changed the group photo\\.",
      "removed the group photo\\.",
      "changed the chat background\\.",
      "removed the chat background\\.",
      "changed their phone number\\.",
      "added .+ to the conversation\\.",
      "removed .+ from the conversation\\.",
    ].join("|") +
    ")$",
);
/** What the exporter prints, with no timestamp, for an announcement it couldn't read. */
const UNKNOWN_ANNOUNCEMENT = "Unable to format announcement!";

const DELETED = "This message was deleted from the conversation!";
const RESPONDED = "This message responded to an earlier message.";
const TAPBACKS = "Tapbacks:";
const MISSING = "Attachment missing!";
const TRANSCRIPTION = "Transcription: ";
/** A reply copied under its parent, and each tapback under "Tapbacks:". */
const INDENT = "    ";

const EDIT_ROW = /^Edited .+? later: (.*)$/;
/** "[Outline ]Sticker from {who}: {path}[ (App: {name})| (Genmoji prompt: {prompt})]" */
const STICKER = /^(?:\S.*? )?Sticker from (.+?): (.*?)(?: \((?:App|Genmoji prompt): .*\))?$/;
/** A copied file (`attachments/12/345.jpeg`) or the original's absolute path. */
const FILE_PATH = /^(?:attachments\/.+|~?\/(?:[^/]+\/)+[^/]+)$/;
/** A bare file name, which the exporter falls back to when it can't place the file: no spaces, a media extension. */
const FILE_NAME = /^[^\s/\\]+\.(?:heic|heics|heif|jpe?g|png|gif|tiff?|bmp|webp|avif|mov|mp4|m4v|3gp|m4a|caf|mp3|wav|aac|amr|pdf|vcf|ics|zip|pluginPayloadAttachment)$/i;

const pad = (n: number): string => String(n).padStart(2, "0");

/**
 * A transcript timestamp as local time with its offset: "Mar 01, 2025  6:00:00 AM" →
 * "2025-03-01T06:00:00-06:00". The offset is this process's time zone at that instant, which is
 * the exporter's as long as both ran on the same machine. "" when it isn't a timestamp.
 */
export function transcriptIso(timestamp: string): string {
  const m = TIMESTAMP_PARTS.exec(timestamp);
  const month = m ? MONTHS.indexOf(m[1]) : -1;
  if (!m || month < 0) return "";
  const [day, year, minute, second] = [Number(m[2]), Number(m[3]), Number(m[5]), Number(m[6])];
  const hour = (Number(m[4]) % 12) + (m[7] === "PM" ? 12 : 0);
  const offset = -new Date(year, month, day, hour, minute, second).getTimezoneOffset();
  const zone = `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${year}-${pad(month + 1)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${zone}`;
}

/** "Loved by Jane", "☕️ by Jane", "Sticker from Jane: {path} from Jane", "Sticker from Jane not found!". */
function parseTapback(line: string): TranscriptTapback {
  const lost = /^Sticker from (.+) not found!$/.exec(line);
  if (lost) return { kind: "Sticker", by: lost[1] };
  const sticker = /Sticker from .+ from (.+)$/.exec(line);
  if (sticker) return { kind: "Sticker", by: sticker[1] };
  // The kind never has " by " in it; a name might.
  const at = line.indexOf(" by ");
  return at > 0 ? { kind: line.slice(0, at), by: line.slice(at + 4) } : { kind: line, by: "" };
}

function entry(timestamp: string, sender: string, kind: TranscriptEntry["kind"], isFromMe: boolean): TranscriptEntry {
  return { timestamp, iso: transcriptIso(timestamp), sender, isFromMe, kind, text: "", attachments: [], tapbacks: [], isReply: false, readReceipt: null, edited: false, deleted: false };
}

const isReplyHeader = (line: string): boolean => line.startsWith(INDENT) && HEADER.test(line.slice(INDENT.length));

/** Fill a message from the lines between its sender and the next entry. */
function readBody(message: TranscriptEntry, body: string[]): void {
  let end = body.length;
  while (end > 0 && body[end - 1] === "") end--;
  if (end > 0 && body[end - 1] === RESPONDED) {
    message.isReply = true;
    end--;
  }

  const text: string[] = [];
  /** The rows of the edit history being read; the last is the text as it stands. */
  let history: string[][] | undefined;
  const closeHistory = (): void => {
    if (history) text.push(...history[history.length - 1]);
    history = undefined;
  };

  let i = 0;
  if (body[0] === DELETED && end > 0) {
    message.deleted = true;
    i = 1;
  }
  while (i < end) {
    const line = body[i];
    if (isReplyHeader(line)) {
      // A copy of a reply, which has its own entry further down: its lines are indented, and blank where its text is.
      closeHistory();
      while (i < end && (body[i] === "" || body[i].startsWith(INDENT))) i++;
      continue;
    }
    if (line === TAPBACKS && i + 1 < end && body[i + 1].startsWith(INDENT) && !isReplyHeader(body[i + 1])) {
      closeHistory();
      for (i++; i < end && body[i].startsWith(INDENT) && !isReplyHeader(body[i]); i++) message.tapbacks.push(parseTapback(body[i].slice(INDENT.length)));
      continue;
    }
    const stamped = STAMPED.exec(line);
    if (stamped) {
      closeHistory();
      message.edited = true;
      history = [[stamped[2]]];
      i++;
      continue;
    }
    const row = history ? EDIT_ROW.exec(line) : null;
    if (history && row) {
      history.push([row[1]]);
      i++;
      continue;
    }
    const sticker = STICKER.exec(line);
    // An audio message's transcription sits under its file, whatever the file's name looks like.
    const transcribed = line !== MISSING && !sticker && i + 1 < end && body[i + 1].startsWith(TRANSCRIPTION);
    if (line === MISSING || sticker || transcribed || FILE_PATH.test(line) || FILE_NAME.test(line)) {
      // The next part of the message: whatever was being edited ends here.
      closeHistory();
      if (line === MISSING) message.attachments.push({ kind: "missing", path: "" });
      else if (sticker) message.attachments.push({ kind: "sticker", path: sticker[2], from: sticker[1] });
      else message.attachments.push({ kind: "file", path: line, ...(transcribed ? { transcription: body[i + 1].slice(TRANSCRIPTION.length) } : {}) });
      if (transcribed) i++;
    }
    // A line that isn't a new row is the rest of a row whose text has several lines.
    else if (history) history[history.length - 1].push(line);
    else text.push(line);
    i++;
  }
  closeHistory();

  while (text.length && text[text.length - 1] === "") text.pop();
  while (text.length && text[0] === "") text.shift();
  message.text = text.join("\n");
}

/**
 * The entries of one transcript file, in the order written.
 *
 * ```ts
 * const entries = parseTranscript(readFileSync("out/+15125550101.txt", "utf8"), { me: "Me" });
 * entries[0];   // { timestamp: "Mar 01, 2025  6:00:00 AM", iso: "2025-03-01T06:00:00-06:00", sender: "+15125550101", isFromMe: false, kind: "message", text: "Hey!", … }
 * ```
 *
 * What stays in `text` as the exporter wrote it: a subject line, "Sent with Confetti", link
 * previews and other app balloons, "Translated from:" with the original under it, and
 * "{who} unsent this message part …!". A message that was unsent whole is an announcement
 * ("unsent a message!").
 */
export function parseTranscript(text: string, options: ParseTranscriptOptions = {}): TranscriptEntry[] {
  const me = options.me ?? "Me";
  // A bare carriage return at the end of a message's line is kept by the exporter; it isn't part of the text.
  const lines = text
    .replace(/^\uFEFF/, "")
    .split("\n")
    .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));

  const entries: TranscriptEntry[] = [];
  /** The message whose body is being collected, and where that body starts. */
  let open: { message: TranscriptEntry; from: number } | undefined;
  const close = (to: number): void => {
    if (open) readBody(open.message, lines.slice(open.from, to));
    open = undefined;
  };

  for (let i = 0; i < lines.length; i++) {
    // Every entry ends with a blank line, so the next starts after one (or starts the file).
    if (i > 0 && lines[i - 1] !== "") continue;
    const line = lines[i];
    const last = i + 1 >= lines.length || lines[i + 1] === "";

    const header = HEADER.exec(line);
    if (header && !last && !lines[i + 1].startsWith(INDENT)) {
      close(i);
      const message = entry(header[1], lines[i + 1], "message", lines[i + 1] === me);
      if (header[2] !== undefined) message.readReceipt = { by: header[2], after: header[3] };
      entries.push(message);
      open = { message, from: i + 2 };
      i++;
      continue;
    }

    // An announcement is one line with a blank after it. In a message's body such a line could
    // also be a one-row edit history, so there it has to say something announcements say.
    const stamped = last ? STAMPED.exec(line) : null;
    const action = stamped ? ACTION.exec(stamped[2]) : null;
    if (stamped && (action || !open)) {
      close(i);
      const who = action ? action[1] : "";
      const announcement = entry(stamped[1], who, "announcement", who === "You" || who === me);
      announcement.text = action ? action[2] : stamped[2];
      entries.push(announcement);
    } else if (line === UNKNOWN_ANNOUNCEMENT && last) {
      close(i);
      const announcement = entry("", "", "announcement", false);
      announcement.text = line;
      entries.push(announcement);
    }
  }
  close(lines.length);
  return entries;
}
