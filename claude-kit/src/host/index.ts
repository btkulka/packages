// @btkulka/claude-kit/host: the chats themselves, in the app's Node side (an
// Electron main process or a server). One ChatHost per app; hand it to a
// transport (../electron/main or ../http) and the screens follow it.

export { ChatHost, SCHEDULED, MAX_AUDIO_BYTES, pathsIn, type Augment, type ChatHostOptions, type ChatNotice, type HostVoice } from "./host.js";
export { nextCron } from "./cron.js";
export { ImageStore, SENDABLE, MAX_SEND_BYTES, type ImageBytes, type ImageTools } from "./images.js";
export { FileStore, MAX_UPLOAD_BYTES, sizeWord } from "./files.js";
export { transcriptTail, transcriptPath, type TranscriptEntry } from "./transcript.js";
export { openTerminal } from "./terminal.js";
export { contextWrapper, contextImagesLine, detailOf, firstLine, labelled, rowMaker, MAX_ITEMS } from "./items.js";
export type { AgentSdk, QueryLike, SdkMessage } from "./sdk.js";
export * from "../index.js";
export type { ChatAgent, AgentSession, AgentOptions, AgentEvent, AgentMessage, AgentPart } from "./agent.js";
