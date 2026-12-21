// @btkulka/imessage-kit: iMessage for Ben's apps. Node only; the app hands in the SQLite driver.
//
// 1. Reading chat.db: conversations, messages, attachments, stats.
// 2. Running imessage-exporter, the export engine.
// 3. Its TXT transcripts as CSV and JSON.

export { chatDbPath, messagesRoot, openChatDb, probeAccess, type AccessProbe } from "./access.js";
export { APPLE_EPOCH_MS, appleDate } from "./dates.js";
export { decodeAttributedBody } from "./typedstream.js";
export { listConversations, type Conversation, type ListConversationsOptions } from "./conversations.js";
export { messages, type Message, type MessageAttachment, type MessageEvent, type MessagesOptions, type Tapback, type TapbackKind } from "./messages.js";
export { handleStats, type HandleStats } from "./stats.js";
export { attachmentFile, expandHome, type AttachmentFile } from "./attachments.js";

export {
  EXPORTER,
  barProgress,
  exportFolder,
  exporterArgs,
  exporterVersion,
  findExporter,
  runExporter,
  runExporterOnChats,
  type ChatsExportOptions,
  type ExportProgress,
  type ExportResult,
  type ExportRun,
  type ExporterOptions,
  type RunExporterOptions,
} from "./exporter.js";
export { sliceChatDb, type SliceResult } from "./slice.js";

// The Full Disk Access helpers live in macos-contacts; here again so an app that only reads
// Messages needn't depend on both.
export { FULL_DISK_ACCESS_URL, isPermissionError, responsibleApp } from "@btkulka/macos-contacts";

export {
  parseTranscript,
  transcriptIso,
  type ParseTranscriptOptions,
  type TranscriptAttachment,
  type TranscriptEntry,
  type TranscriptReadReceipt,
  type TranscriptTapback,
} from "./transcript.js";
export {
  CSV_COLUMNS,
  convertTranscripts,
  toCsv,
  type ConversationEntry,
  type ConvertedFile,
  type ConvertTranscriptsOptions,
  type ConvertTranscriptsResult,
  type TranscriptFormat,
} from "./convert.js";
