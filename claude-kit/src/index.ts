// @btkulka/claude-kit: Claude Code chats in any of Ben's apps, the way the
// Benhäus panel has them. This root entry is the shared part (types, the
// change protocol, the words the screens use), with no Node and no DOM.
// The host is "/host", the transports "/electron/main", "/electron/preload"
// and "/http" + "/client", the screens "/react" and "/element".

export type {
  AppPage,
  AskDecision,
  AudioBytesOut,
  AudioIn,
  ChatVoice,
  ScreenContext,
  SentContext,
  BlockAnswer,
  BlockSpec,
  BlockState,
  ChatBlock,
  RawAnswer,
  ChatAsk,
  ChatCommand,
  ChatJob,
  ChatSettings, AgentApproval, AgentEffort,
  ChatImage,
  ChatItem,
  ChatPatch,
  ChatsPatch,
  ChatsState,
  ChatState,
  ChatStreamDelta,
  ClaudeEvent,
  ClaudeMode,
  ClaudeTransport,
  FileBytesOut,
  ImageBytesOut,
  ChatFile,
  NewChatFile,
  NewChatImage,
  NewChatOptions,
  PastChat,
  ThumbSize,
} from "./types.js";
export { applyChat, applyChats, applyStream, diffItems } from "./patch.js";
export { speakable, speechChunks } from "./speech.js";
export { Vad, SPEECH_RATE, downsample, joinFrames, rms, speechWav, wavBytes, type VadOptions } from "./audio.js";
export { MODES, chatWord, chatsWord, chatsSignal, modelName, toolLabel, needsSignIn, showPath, folderName, relTime, isScheduled, runningJobs, nextScheduled, whenWord } from "./words.js";
