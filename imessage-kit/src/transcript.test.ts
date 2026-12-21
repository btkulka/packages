// The transcripts here are the expected strings of upstream's own tests at tag 5.0.1
// (imessage-exporter/src/exporters/txt/tests/*.rs, named beside each), and at the end the real
// tool's output on a fixture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTranscript, transcriptIso, type TranscriptEntry } from "./transcript.js";

const STAMP = "May 17, 2022  5:29:42 PM";

/** A message as the parser should give it, with only what differs from a plain one spelled out. */
const message = (over: Partial<TranscriptEntry>): TranscriptEntry => ({
  timestamp: STAMP,
  iso: transcriptIso(STAMP),
  sender: "Me",
  isFromMe: true,
  kind: "message",
  text: "",
  attachments: [],
  tapbacks: [],
  isReply: false,
  readReceipt: null,
  edited: false,
  deleted: false,
  ...over,
});

test("transcriptIso reads the timestamp as local time with its offset", () => {
  // The offset is whatever this machine's zone was at that instant, worked out the same way here.
  const offset = -new Date(2025, 2, 1, 6, 0, 0).getTimezoneOffset();
  const zone = `${offset < 0 ? "-" : "+"}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0")}:${String(Math.abs(offset) % 60).padStart(2, "0")}`;
  assert.equal(transcriptIso("Mar 01, 2025  6:00:00 AM"), `2025-03-01T06:00:00${zone}`);
  // The same instant either way.
  assert.equal(new Date(transcriptIso("Mar 01, 2025  6:00:00 AM")).getTime(), new Date(2025, 2, 1, 6, 0, 0).getTime());
  assert.match(transcriptIso("Dec 31, 2000  5:00:00 PM"), /^2000-12-31T17:00:00[+-]\d{2}:\d{2}$/);
  assert.match(transcriptIso("Jan 09, 2024 12:05:09 AM"), /^2024-01-09T00:05:09/);
  assert.match(transcriptIso("Jan 09, 2024 12:05:09 PM"), /^2024-01-09T12:05:09/);
  assert.match(transcriptIso("Nov 30, 2023 11:59:59 PM"), /^2023-11-30T23:59:59/);
  assert.equal(transcriptIso("yesterday"), "");
  assert.equal(transcriptIso("Foo 01, 2025  6:00:00 AM"), "");
});

test("a message from me and one from a contact", () => {
  // messages.rs: can_format_txt_from_me_normal, can_format_txt_from_them_normal
  const text = "May 17, 2022  5:29:42 PM\nMe\nHello world\n\n" + "May 17, 2022  5:29:42 PM\nSample Contact\nHello world\n\n";
  assert.deepEqual(parseTranscript(text), [message({ text: "Hello world" }), message({ sender: "Sample Contact", isFromMe: false, text: "Hello world" })]);
});

test("read receipts name who read it and how long after", () => {
  // messages.rs: can_format_txt_from_me_normal_read, can_format_txt_from_them_normal_read, can_format_txt_from_them_custom_name_read
  const text =
    "May 17, 2022  5:29:42 PM (Read by them after 1 hour, 49 seconds)\nMe\nHello world\n\n" +
    "May 17, 2022  5:29:42 PM (Read by you after 1 hour, 49 seconds)\nSample Contact\nHello world\n\n" +
    "May 17, 2022  5:29:42 PM (Read by Name after 1 hour, 49 seconds)\nSample Contact\nHello world\n\n";
  const entries = parseTranscript(text);
  assert.deepEqual(
    entries.map((e) => e.readReceipt),
    [
      { by: "them", after: "1 hour, 49 seconds" },
      { by: "you", after: "1 hour, 49 seconds" },
      { by: "Name", after: "1 hour, 49 seconds" },
    ],
  );
  // The timestamp is the time alone, as on a message without a receipt.
  assert.deepEqual(
    entries.map((e) => [e.timestamp, e.text]),
    [
      [STAMP, "Hello world"],
      [STAMP, "Hello world"],
      [STAMP, "Hello world"],
    ],
  );
});

test("a deleted message says so and keeps its text", () => {
  // messages.rs: can_format_txt_from_me_normal_deleted
  const text = "May 17, 2022  5:29:42 PM\nMe\nThis message was deleted from the conversation!\nHello world\n\n";
  assert.deepEqual(parseTranscript(text), [message({ text: "Hello world", deleted: true })]);
});

test("effects, SharePlay, translations and link previews stay in the text as written", () => {
  // messages.rs: expressive_renders_via_display_impl, can_format_txt_shareplay, can_format_txt_translated_message,
  // can_format_txt_single_url_no_bundle_id, can_format_txt_started_sharing_location_them
  const text =
    "May 17, 2022  5:29:42 PM\nMe\nHello world\nSent with Confetti\n\n" +
    "May 17, 2022  5:29:42 PM\nMe\nSharePlay Message\nEnded\n\n" +
    "Dec 31, 2000  5:00:00 PM\nUnknown\nOh, il a traduit ce que j'ai envoyé !\nTranslated from:\nOh it translated what I sent!\n\n" +
    "May 17, 2022  5:29:42 PM\nUnknown\nhttps://www.ghacks.net/2020/01/23/lastpass-no-longer-listed-on-the-chrome-web-store/\nLastPass no longer listed on the Chrome Web Store - gHacks Tech News\nLastPass customers and new users searching for password managers on Google's Chrome Web Store may have noticed that the LastPass extension for Google Chrome is currently no longer listed on the store.\n\n" +
    "Dec 31, 2000  5:00:00 PM\nUnknown\nStarted sharing location!\n\n";
  const entries = parseTranscript(text);
  assert.deepEqual(
    entries.map((e) => e.text),
    [
      "Hello world\nSent with Confetti",
      "SharePlay Message\nEnded",
      "Oh, il a traduit ce que j'ai envoyé !\nTranslated from:\nOh it translated what I sent!",
      "https://www.ghacks.net/2020/01/23/lastpass-no-longer-listed-on-the-chrome-web-store/\nLastPass no longer listed on the Chrome Web Store - gHacks Tech News\nLastPass customers and new users searching for password managers on Google's Chrome Web Store may have noticed that the LastPass extension for Google Chrome is currently no longer listed on the store.",
      "Started sharing location!",
    ],
  );
  // A link is text, not an attachment's path.
  assert.deepEqual(
    entries.map((e) => e.attachments.length),
    [0, 0, 0, 0, 0],
  );
  assert.equal(entries[2].timestamp, "Dec 31, 2000  5:00:00 PM");
});

test("text that looks like a time, a price or a tracking number is still text", () => {
  // text_effects.rs: the expected strings of its date and currency/tracking tests
  const text = "May 17, 2022  5:29:42 PM\nMe\n8:00 pm\n\n" + "May 17, 2022  5:29:42 PM\nMe\n$16 1Z999AA10123456784 AS 1111\n\n" + "May 17, 2022  5:29:42 PM\nMe\n🅱️Bold_Underline\n\n";
  assert.deepEqual(
    parseTranscript(text).map((e) => [e.text, e.edited, e.attachments.length]),
    [
      ["8:00 pm", false, 0],
      ["$16 1Z999AA10123456784 AS 1111", false, 0],
      ["🅱️Bold_Underline", false, 0],
    ],
  );
});

test("announcements are one line: who, and what happened", () => {
  // announcements.rs, every expected string in it
  const lines = [
    "May 17, 2022  5:29:42 PM You named the conversation Hello world",
    "May 17, 2022  5:29:42 PM You removed Other from the conversation.",
    "May 17, 2022  5:29:42 PM Other removed Second from the conversation.",
    "May 17, 2022  5:29:42 PM Other changed their phone number.",
    "May 17, 2022  5:29:42 PM You added Other to the conversation.",
    "May 17, 2022  5:29:42 PM You left the conversation.",
    "May 17, 2022  5:29:42 PM You removed the group photo.",
    "May 17, 2022  5:29:42 PM You changed the group photo.",
    "May 17, 2022  5:29:42 PM You removed the chat background.",
    "May 17, 2022  5:29:42 PM You changed the chat background.",
    "May 17, 2022  5:29:42 PM You kept an audio message.",
    // edited.rs: can_format_txt_conversion_fully_unsent
    "May 17, 2022  5:29:42 PM You unsent a message!",
  ];
  const entries = parseTranscript(lines.map((line) => `${line}\n\n`).join(""));
  assert.equal(entries.length, lines.length);
  for (const e of entries) {
    assert.equal(e.kind, "announcement");
    assert.equal(e.timestamp, STAMP);
    assert.equal(e.iso, transcriptIso(STAMP));
  }
  assert.deepEqual(
    entries.map((e) => [e.sender, e.isFromMe, e.text]),
    [
      ["You", true, "named the conversation Hello world"],
      ["You", true, "removed Other from the conversation."],
      ["Other", false, "removed Second from the conversation."],
      ["Other", false, "changed their phone number."],
      ["You", true, "added Other to the conversation."],
      ["You", true, "left the conversation."],
      ["You", true, "removed the group photo."],
      ["You", true, "changed the group photo."],
      ["You", true, "removed the chat background."],
      ["You", true, "changed the chat background."],
      ["You", true, "kept an audio message."],
      ["You", true, "unsent a message!"],
    ],
  );
});

test("with -m the owner's name stands where Me and You would", () => {
  // announcements.rs: the custom-name rename ("Name named the conversation Hello world")
  const text = "May 17, 2022  5:29:42 PM Name named the conversation Hello world\n\n" + "May 17, 2022  5:29:42 PM\nName\nHello world\n\n" + "May 17, 2022  5:29:42 PM\nMe\nI'm a contact called Me\n\n";
  assert.deepEqual(
    parseTranscript(text, { me: "Name" }).map((e) => [e.kind, e.sender, e.isFromMe]),
    [
      ["announcement", "Name", true],
      ["message", "Name", true],
      ["message", "Me", false],
    ],
  );
  // Read without the name, nothing in it is the owner's.
  assert.deepEqual(
    parseTranscript(text).map((e) => e.isFromMe),
    [false, false, true],
  );
});

test("a sender's name with spaces is told from what they did", () => {
  // The real tool's output with -m "Ben K" and a contact named in Contacts.
  const text = "Mar 02, 2025  3:24:20 AM Ben K added +15125550199 to the conversation.\n\n" + "Mar 02, 2025  3:25:20 AM Mary Ann Lee removed the group photo.\n\n" + "Mar 02, 2025  3:26:20 AM Ben K named the conversation Me, renamed, again\n\n";
  assert.deepEqual(
    parseTranscript(text, { me: "Ben K" }).map((e) => [e.sender, e.isFromMe, e.text]),
    [
      ["Ben K", true, "added +15125550199 to the conversation."],
      ["Mary Ann Lee", false, "removed the group photo."],
      ["Ben K", true, "named the conversation Me, renamed, again"],
    ],
  );
});

test("an announcement the exporter couldn't format has no time or sender", () => {
  // announcements.rs: "Unable to format announcement!\n\n"
  const text = "May 17, 2022  5:29:42 PM\nMe\nHello world\n\n" + "Unable to format announcement!\n\n" + "May 17, 2022  5:29:42 PM You left the conversation.\n\n";
  const entries = parseTranscript(text);
  assert.deepEqual(
    entries.map((e) => [e.kind, e.timestamp, e.iso, e.sender, e.text]),
    [
      ["message", STAMP, transcriptIso(STAMP), "Me", "Hello world"],
      ["announcement", "", "", "", "Unable to format announcement!"],
      ["announcement", STAMP, transcriptIso(STAMP), "You", "left the conversation."],
    ],
  );
});

test("an unsent part and a missing attachment in one message", () => {
  // edited.rs: can_format_txt_conversion_final_unsent (the text's own carriage returns are dropped)
  const text = "May 17, 2022  5:29:42 PM\nMe\nFrom arbitrary byte stream:\r\nAttachment missing!\nTo native Rust data structures:\r\nYou unsent this message part 1 hour, 49 seconds after sending!\n\n";
  assert.deepEqual(parseTranscript(text), [
    message({
      text: "From arbitrary byte stream:\nTo native Rust data structures:\nYou unsent this message part 1 hour, 49 seconds after sending!",
      attachments: [{ kind: "missing", path: "" }],
    }),
  ]);
  // edited.rs: can_format_txt_unsent_from_them_resolves_contact_name
  const them = "May 17, 2022  5:29:42 PM\nSample Contact\nSample Contact unsent this message part 1 hour, 49 seconds after sending!\n\n";
  assert.equal(parseTranscript(them)[0].text, "Sample Contact unsent this message part 1 hour, 49 seconds after sending!");
});

test("an edit history gives the text as it stands", () => {
  // edited.txt: the first row is "{timestamp} {text}", each later one "Edited {diff} later: {text}"
  // (edited.rs: edited_history_renders_unindented has the rows; message.txt puts them in a body).
  const text =
    "May 17, 2022  5:29:42 PM\nMe\nMay 17, 2022  5:29:42 PM first\nEdited 30 seconds later: second\nEdited 2 minutes later: third, finally\n\n" +
    "May 17, 2022  5:31:00 PM\nSample Contact\nnot edited\n\n";
  assert.deepEqual(parseTranscript(text), [message({ text: "third, finally", edited: true }), message({ timestamp: "May 17, 2022  5:31:00 PM", iso: transcriptIso("May 17, 2022  5:31:00 PM"), sender: "Sample Contact", isFromMe: false, text: "not edited" })]);
});

test("an edit history's rows can have several lines, and the next part ends it", () => {
  const text =
    "May 17, 2022  5:29:42 PM\nMe\nMay 17, 2022  5:29:42 PM first\nstill first\nEdited 30 seconds later: second\nstill second\nattachments/3/12.jpeg\nand a caption\nTapbacks:\n    Loved by Sample Contact\n\n";
  assert.deepEqual(parseTranscript(text), [
    message({
      text: "second\nstill second\nand a caption",
      edited: true,
      attachments: [{ kind: "file", path: "attachments/3/12.jpeg" }],
      tapbacks: [{ kind: "Loved", by: "Sample Contact" }],
    }),
  ]);
});

test("a one-row edit history is not taken for an announcement, nor an announcement for an edit", () => {
  const text =
    // The row follows the sender, not a blank line: it is in the body.
    "May 17, 2022  5:29:42 PM\nMe\nMay 17, 2022  5:29:42 PM You left the conversation.\n\n" +
    // After a blank line inside a body, only something an announcement says ends the message.
    "May 17, 2022  5:29:42 PM\nMe\nfirst part\n\nMay 17, 2022  5:29:42 PM just some edited text\n\n" +
    "May 17, 2022  5:30:00 PM Sample Contact left the conversation.\n\n";
  assert.deepEqual(
    parseTranscript(text).map((e) => [e.kind, e.sender, e.text, e.edited]),
    [
      ["message", "Me", "You left the conversation.", true],
      ["message", "Me", "first part\n\njust some edited text", true],
      ["announcement", "Sample Contact", "left the conversation.", false],
    ],
  );
});

test("tapbacks are read off the message they are under", () => {
  // tapbacks.rs: tapbacks_render_with_inner_inset_only for the block; the lines are the expected
  // strings of can_format_txt_tapback_me, _them, _custom_emoji, _custom_sticker and _custom_sticker_exists.
  const text =
    "May 17, 2022  5:29:42 PM\nMe\nI can drive\nTapbacks:\n    Loved by Me\n    Liked by Sample\n\n" +
    "May 17, 2022  5:29:42 PM\nSample Contact\nSure\nTapbacks:\n    Loved by Sample Contact\n    ☕️ by Sample Contact\n    Sticker from Sample Contact not found!\n" +
    "    Sticker from Sample Contact: /Users/x/Library/Messages/StickerCache/8e682c381ab52ec2-289D9E83-33EE-4153-AF13-43DB31792C6F/289D9E83-33EE-4153-AF13-43DB31792C6F.heic (App: Free People) from Sample Contact\n\n";
  const entries = parseTranscript(text);
  assert.deepEqual(entries[0], message({ text: "I can drive", tapbacks: [{ kind: "Loved", by: "Me" }, { kind: "Liked", by: "Sample" }] }));
  assert.equal(entries[1].text, "Sure");
  assert.deepEqual(entries[1].tapbacks, [
    { kind: "Loved", by: "Sample Contact" },
    { kind: "☕️", by: "Sample Contact" },
    { kind: "Sticker", by: "Sample Contact" },
    { kind: "Sticker", by: "Sample Contact" },
  ]);
  assert.deepEqual(entries[1].attachments, []);
});

test("attachments are paths, with a transcription under audio", () => {
  // attachments.rs: can_format_txt_attachment_audio_transcript ("Audio Message.caf\nTranscription: Test"),
  // dispatch_part_body_advances_index_after_sticker ("a/b/c/d.jpg" is its stand-in path; real ones below)
  const text =
    "May 17, 2022  5:29:42 PM\nMe\nAudio Message.caf\nTranscription: Test\n\n" +
    "May 17, 2022  5:29:42 PM\nMe\n/Users/x/Library/Messages/Attachments/bd/13/9E1C5A44-2B7D-4C0E-9F31-6A8D2E5B7C10/Drawing.png\nHere is the map\n\n" +
    "May 17, 2022  5:29:42 PM\nMe\nattachments/1/4.png\nattachments/1/5.jpeg\n\n" +
    "May 17, 2022  5:29:42 PM\nMe\nIMG_1234.HEIC\n\n" +
    "May 17, 2022  5:29:42 PM\nMe\nAttachment missing!\n\n";
  assert.deepEqual(
    parseTranscript(text).map((e) => [e.text, e.attachments]),
    [
      ["", [{ kind: "file", path: "Audio Message.caf", transcription: "Test" }]],
      ["Here is the map", [{ kind: "file", path: "/Users/x/Library/Messages/Attachments/bd/13/9E1C5A44-2B7D-4C0E-9F31-6A8D2E5B7C10/Drawing.png" }]],
      [
        "",
        [
          { kind: "file", path: "attachments/1/4.png" },
          { kind: "file", path: "attachments/1/5.jpeg" },
        ],
      ],
      ["", [{ kind: "file", path: "IMG_1234.HEIC" }]],
      ["", [{ kind: "missing", path: "" }]],
    ],
  );
});

test("text that only mentions a file or starts with a slash is not an attachment", () => {
  const text = "May 17, 2022  5:29:42 PM\nMe\ncheck out vacation.jpg\n\n" + "May 17, 2022  5:29:42 PM\nMe\n/shrug\n\n" + "May 17, 2022  5:29:42 PM\nMe\nMeet at 5.30pm\n\n";
  assert.deepEqual(
    parseTranscript(text).map((e) => [e.text, e.attachments.length]),
    [
      ["check out vacation.jpg", 0],
      ["/shrug", 0],
      ["Meet at 5.30pm", 0],
    ],
  );
});

test("stickers are attachments that say who sent them", () => {
  // attachments.rs: can_format_txt_attachment_sticker, _sticker_genmoji, _sticker_app
  const text =
    "May 17, 2022  5:29:42 PM\nMe\nOutline Sticker from Me: imessage-database/test_data/stickers/outline.heic\n" +
    "Sticker from Me: imessage-database/test_data/stickers/outline.heic (Genmoji prompt: Example description)\n" +
    "Sticker from Me: imessage-database/test_data/stickers/outline.heic (App: Free People)\n\n";
  assert.deepEqual(parseTranscript(text), [
    message({
      attachments: [
        { kind: "sticker", path: "imessage-database/test_data/stickers/outline.heic", from: "Me" },
        { kind: "sticker", path: "imessage-database/test_data/stickers/outline.heic", from: "Me" },
        { kind: "sticker", path: "imessage-database/test_data/stickers/outline.heic", from: "Me" },
      ],
    }),
  ]);
});

test("blank lines and indented lines inside a message are its text", () => {
  const text = "May 17, 2022  5:29:42 PM\nMe\nLine one\n\nLine three after a blank\n    an indented line\n\n\nlast\n\n" + "May 17, 2022  5:30:00 PM\nSample Contact\nnext\n\n";
  const entries = parseTranscript(text);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].text, "Line one\n\nLine three after a blank\n    an indented line\n\n\nlast");
  assert.equal(entries[1].text, "next");
});

test("nothing in, nothing out; a byte order mark and CRLF line ends are read through", () => {
  assert.deepEqual(parseTranscript(""), []);
  assert.deepEqual(parseTranscript("\n\n"), []);
  assert.deepEqual(parseTranscript("just some notes\nnot a transcript\n"), []);
  assert.deepEqual(parseTranscript("\uFEFFMay 17, 2022  5:29:42 PM\r\nMe\r\nHello world\r\n\r\n"), [message({ text: "Hello world" })]);
  // A last entry cut off before its blank line still counts.
  assert.deepEqual(parseTranscript("May 17, 2022  5:29:42 PM\nMe\nHello world"), [message({ text: "Hello world" })]);
});

// What imessage-exporter 5.0.1 wrote for a group chat seeded with a thread reply, tapbacks
// (one an emoji), a rename, an add, a leave, an attachment, read receipts and text with a blank line.
const REAL = `Mar 02, 2025  3:20:00 AM
jane@example.com
Group: who is driving?
Tapbacks:
    Liked by Me

Mar 02, 2025  3:21:00 AM
Me
I can drive
Tapbacks:
    Loved by jane@example.com
    ☕️ by +15125550101
    Mar 02, 2025  3:22:00 AM
    jane@example.com
    Replying in thread: thanks!


Mar 02, 2025  3:22:00 AM
jane@example.com
Replying in thread: thanks!
This message responded to an earlier message.

Mar 02, 2025  3:23:20 AM jane@example.com named the conversation Trip Crew 2025

Mar 02, 2025  3:24:20 AM You added +15125550199 to the conversation.

Mar 02, 2025  3:25:20 AM +15125550101 left the conversation.

Mar 02, 2025  3:26:20 AM You named the conversation Me, renamed, again

Mar 02, 2025  3:26:40 AM
+15125550101
/Users/benkulka/Library/Messages/Attachments/bd/13/9E1C5A44-2B7D-4C0E-9F31-6A8D2E5B7C10/Drawing.png
Here is the map

Mar 02, 2025  3:27:40 AM (Read by you after 1 minute)
jane@example.com
Read receipt one

Mar 02, 2025  3:29:40 AM (Read by them after 20 seconds)
Me
Line one

Line three after a blank

`;

test("the real tool's group transcript", () => {
  const entries = parseTranscript(REAL);
  assert.deepEqual(
    entries.map((e) => [e.kind, e.timestamp, e.sender, e.isFromMe, e.text]),
    [
      ["message", "Mar 02, 2025  3:20:00 AM", "jane@example.com", false, "Group: who is driving?"],
      ["message", "Mar 02, 2025  3:21:00 AM", "Me", true, "I can drive"],
      // The reply is listed once, at its own time, not also as the copy under the message it answers.
      ["message", "Mar 02, 2025  3:22:00 AM", "jane@example.com", false, "Replying in thread: thanks!"],
      ["announcement", "Mar 02, 2025  3:23:20 AM", "jane@example.com", false, "named the conversation Trip Crew 2025"],
      ["announcement", "Mar 02, 2025  3:24:20 AM", "You", true, "added +15125550199 to the conversation."],
      ["announcement", "Mar 02, 2025  3:25:20 AM", "+15125550101", false, "left the conversation."],
      ["announcement", "Mar 02, 2025  3:26:20 AM", "You", true, "named the conversation Me, renamed, again"],
      ["message", "Mar 02, 2025  3:26:40 AM", "+15125550101", false, "Here is the map"],
      ["message", "Mar 02, 2025  3:27:40 AM", "jane@example.com", false, "Read receipt one"],
      ["message", "Mar 02, 2025  3:29:40 AM", "Me", true, "Line one\n\nLine three after a blank"],
    ],
  );
  assert.deepEqual(entries[0].tapbacks, [{ kind: "Liked", by: "Me" }]);
  assert.deepEqual(entries[1].tapbacks, [
    { kind: "Loved", by: "jane@example.com" },
    { kind: "☕️", by: "+15125550101" },
  ]);
  assert.deepEqual(
    entries.map((e) => e.isReply),
    [false, false, true, false, false, false, false, false, false, false],
  );
  assert.deepEqual(entries[7].attachments, [{ kind: "file", path: "/Users/benkulka/Library/Messages/Attachments/bd/13/9E1C5A44-2B7D-4C0E-9F31-6A8D2E5B7C10/Drawing.png" }]);
  assert.deepEqual(entries[8].readReceipt, { by: "you", after: "1 minute" });
  assert.deepEqual(entries[9].readReceipt, { by: "them", after: "20 seconds" });
  for (const e of entries) assert.match(e.iso, /^2025-03-02T03:2\d:\d{2}[+-]\d{2}:\d{2}$/);
});

test("a reply copied under its parent is skipped with everything under it", () => {
  // message.txt in the reply context, indented by push_indented (tapbacks.rs:
  // push_indented_stacks_on_tapback_inner_inset): a reply's own tapbacks sit at eight spaces,
  // and replies.txt puts a blank line after each reply.
  const text =
    "May 17, 2022  5:29:42 PM\nMe\nparent\n" +
    "    May 17, 2022  5:30:00 PM (Read by them after 5 seconds)\n    Sample Contact\n    first reply\n\n    with a blank line in it\n    Tapbacks:\n        Loved by Me\n\n" +
    "    May 17, 2022  5:31:00 PM\n    Me\n    second reply\n\n" +
    "\n" +
    "May 17, 2022  5:30:00 PM (Read by them after 5 seconds)\nSample Contact\nfirst reply\n\nwith a blank line in it\nTapbacks:\n    Loved by Me\nThis message responded to an earlier message.\n\n";
  const entries = parseTranscript(text);
  assert.deepEqual(
    entries.map((e) => [e.sender, e.text, e.isReply, e.tapbacks.length]),
    [
      ["Me", "parent", false, 0],
      ["Sample Contact", "first reply\n\nwith a blank line in it", true, 1],
    ],
  );
});
