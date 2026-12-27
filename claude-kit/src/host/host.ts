import { agentQuery, transcript, type ChatAgent } from "./agent.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { answerFor, checkSpec, expiredOutcome, isDisplayKind, outcomeOf, outcomeText, settled, shownOutcome, withPolicy, type BlockOutcome, type BlockSpec, type ChatBlock, type PageCsp } from "@btkulka/chat-blocks";
import { diffItems } from "../patch.js";
import type {
  AppPage,
  AskDecision,
  RawAnswer,
  ChatAsk,
  ChatCommand,
  ChatFile,
  ChatImage,
  ChatItem,
  ChatJob,
  ChatPatch,
  ChatsPatch,
  ChatsState,
  ChatState,
  ChatStreamDelta,
  ClaudeEvent,
  ClaudeMode,
  FileBytesOut,
  ImageBytesOut,
  NewChatFile,
  NewChatImage,
  NewChatOptions,
  PastChat,
  ThumbSize,
  ChatLimits,
  ChatSettings,
  ChatVerbosity,
  ChatVoice,
  AudioBytesOut,
  SentContext,
} from "../types.js";
import { asBytes } from "../bytes.js";
import { fileType, MAX_FILE_BYTES, readablePath } from "./blockfiles.js";
import { FileStore } from "./files.js";
import { ImageStore, type ImageTools } from "./images.js";
import { ASK_TOOL, BLOCK_SERVER, BLOCK_TOOL, BLOCK_TOOL_DESCRIPTION, BLOCK_TOOL_NAME, blockToolShape, questionAnswers, questionsBlock, type ZodLike } from "./blocks.js";
import { contextImagesLine, contextWrapper, detailOf, firstLine, fromWrapper, labelled, MAX_ITEMS, rowMaker } from "./items.js";
import { needsSignIn, toolLabel } from "../words.js";
import type { AgentSdk, CanUseToolLike, PermissionResultLike, QueryLike, Said, SdkMessage, SdkUserMessage, SlashCommandLike, ToolResultLike } from "./sdk.js";
import { nextCron } from "./cron.js";
import { openTerminal } from "./terminal.js";
import { transcriptTail } from "./transcript.js";

// An app's chats, each a standing Claude Code session hosted with the Agent
// SDK (lifted from the Benhäus panel, main/claude.ts). query() reads the
// person's messages from a queue, so a session stays up between them. A chat
// on screen reads its conversation so far from the tail of its transcript; its
// session starts at the first message (or as one is typed) and picks the same
// conversation back up after a restart. One that's sat off screen a while, or
// on screen with nothing said for longer, lets its process go and picks up the
// same way. Past chats picks any conversation Claude Code kept back up as a
// chat of its own. Each is the person's own Claude Code: their sign-in,
// settings, CLAUDE.md files, skills and MCP servers, plus the app's own
// servers, working in the folder it began in. Anything its mode doesn't allow
// comes to the screens as an ask.

/** User and assistant entries read back from a transcript's end: enough for MAX_ITEMS rows when most are tool calls and their results. */
const TAIL_ENTRIES = 900;

const IMAGES_NOTE =
  "This chat shows images: ones the person attaches come with their message, and to show them one, put it in your reply as markdown, ![what it is](a path or an https address), on a line of its own; they can open it large or save it. An audio file (.mp3, .wav, .ogg, .m4a, .flac) the same way, ![what it is](a path), on a line of its own, plays in a small player.";

const BLOCKS_NOTE = `To have the person pick an image or listen and pick an audio file (one carousel or list, or a group of them picked together), choose between options, confirm, fill in a few fields, log numbers (tally) or pick a day (when), call ${BLOCK_TOOL_NAME} instead of asking in words and ending your turn: the chat draws it, and their answer comes back as the tool's result. To show figures (streaks, trends, a review), use its stats kind instead of a table.`;

type Value<T> = T | (() => T);
const val = <T>(v: Value<T>): T => (typeof v === "function" ? (v as () => T)() : v);
/** A time of day, as a note or Claude reads it: "14:05". */
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export interface ChatNotice {
  kind: "needs" | "info";
  title: string;
  detail?: string;
}

/** What the app's augment adds to a message: words, or words with a label, images and files. */
export type Augment = string | undefined | { text?: string; label?: string; images?: NewChatImage[]; files?: NewChatFile[] };

/** The host's voice (its `voice` option): what turns a recording into words, and words into speech. */
export interface HostVoice {
  /** A recording (the screens send 16 kHz mono WAV) → its words; "" when nothing was said. */
  transcribe?(audio: { data: Buffer; type: string }, o: { chat?: ChatState }): Promise<string>;
  /** A reply's words, already plain (speakable) → audio for the screens to play. */
  speak?(text: string, o: { chat?: ChatState }): Promise<{ data: Uint8Array; type: string }>;
  /** A mic is opening: get ready (load the model), so the first clip doesn't wait on it. */
  warm?(): Promise<void>;
  /** The host is ending: let go of what it holds (a server, a model). */
  dispose?(): void;
}

/** A recording over this is refused: a minute and more of 16 kHz WAV is ~2 MB. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

/** Audio as a transport carried it: bytes (IPC), a Node Buffer written as JSON, an array or keyed object of numbers, or base64. */
function audioBytes(x: unknown): Buffer {
  if (typeof x === "string") return Buffer.from(x.replace(/^data:[^,]*,/, ""), "base64");
  if (x && typeof x === "object" && !(x instanceof Uint8Array) && !(x instanceof ArrayBuffer) && !Array.isArray(x) && (x as { type?: unknown }).type !== "Buffer") {
    // A Uint8Array written as JSON: {"0": 82, "1": 73, …}.
    const o = x as Record<string, number>;
    return Buffer.from(Object.keys(o).sort((a, b) => Number(a) - Number(b)).map((k) => o[k]));
  }
  return Buffer.from(asBytes(x));
}

const isThenable = <T>(x: T | Promise<T>): x is Promise<T> => typeof (x as { then?: unknown } | undefined)?.then === "function";

/** An image ready to go: kept for the screens, and its bytes for Claude. */
type Attached = { image: ChatImage; data: string; type: string };
/** What the app's augment added, ready to go. */
type Extra = { text?: string; label?: string; images: Attached[]; files: ChatFile[]; note?: string };

export interface ChatHostOptions {
  agents?: ChatAgent[];
  preferredAgent?: () => Promise<({ agent: string; model?: string } & Pick<ChatSettings, "approvalPolicy" | "effort">) | undefined>;
  /** The Agent SDK, loaded by the app: `() => import("@anthropic-ai/claude-agent-sdk")`. Typed loosely so any version's module fits; the host uses the parts in sdk.ts. */
  sdk: () => Promise<unknown>;
  /** Where the host keeps its chats (claude-chats.json) and their images (chat-images/). */
  dataDir: string;
  /** The app, as Claude Code's client id names it: "orange-friction/0.1.0". */
  app: string;
  /** The folder new chats work in: usually the app's own repo. */
  folder: Value<string>;
  /** New chats' model (an alias or id, "" for Claude Code's default). Left out, the last one picked in a chat. */
  model?: Value<string>;
  /** New chats' mode. Left out, the last one picked in a chat, else "default" (asks before edits and commands). */
  mode?: Value<ClaudeMode>;
  /** Added to Claude Code's own system prompt: what the app is and what its tools do. */
  systemPrompt?: Value<string>;
  /** The note on showing images, added after `systemPrompt`; false leaves it out. */
  imagesNote?: string | false;
  /**
   * Embedded blocks (@btkulka/chat-blocks): each session gets the await_feedback tool (pick, choice, confirm, form,
   * an app's ui:// page), whose call waits for the person's answer, and AskUserQuestion comes as a block too.
   * false: neither (AskUserQuestion stays off, its questions coming as plain text). Default true; off by itself
   * with an SDK that can't host an in-process tool.
   */
  blocks?: boolean;
  /** The note on blocks, added after the images note; false leaves it out. */
  blocksNote?: string | false;
  /** The app's own MCP servers, beside the person's: an SDK server (createSdkMcpServer), stdio or HTTP. */
  mcpServers?: Value<Record<string, unknown>>;
  /** Anything else for query(), per chat (allowedTools, settingSources, hooks…). The host's own options win over these. */
  queryOptions?: (chat: { id: string; folder: string }) => Record<string, unknown>;
  /** The tag a new chat's page context travels in, ahead of the first message: "app-context". */
  contextTag?: string;
  /** The tag the line saying where a message was sent from travels in, ahead of its words (send's `from`): "sent-from". */
  fromTag?: string;
  /**
   * The app's own context for a message, from its words: it goes to Claude ahead of them, out of sight, in the
   * context tag. Benhäus says which apps the message tags with @ (the screens' `ui.mentions`) and to load them.
   * Undefined or "": nothing added. It can be async, and return more than words: `{ text, label, images, files }`
   * (a screenshot of the page, a record's file). Images go to Claude as pictures after the person's, files as
   * paths; neither shows as the person's, and `label` names it under the message ("From the app" without one).
   * `o.context` is what the page sent with the message (its chips). One that takes longer than `augmentMs` (5 s)
   * or throws is left out, with a note.
   */
  augment?: (text: string, chat: ChatState, o: { context: SentContext[] }) => Augment | Promise<Augment>;
  /** How long a message waits for `augment`: 5 seconds. */
  augmentMs?: number;
  /**
   * Voice: speech to text for the screens' mic (dictation, and voice mode), and replies read aloud.
   * `whisperCpp()` (@btkulka/claude-kit/voice) is a local transcribe; leave out `speak` and the screens use the
   * browser's voices. `dispose` runs when the host ends (a whisper server stops).
   */
  voice?: HostVoice;
  /** Past chats: only the app's folder's conversations ("folder", the default) or every one on the machine ("all"). */
  pastChats?: "folder" | "all" | "none";
  /**
   * The modes a chat may be in, for a host other people use. Left out, every mode. Any other is refused
   * (configure throws), a chat saved in one starts in the first of these, and Bypass ("bypassPermissions") is
   * only possible when it's listed.
   */
  modes?: ClaudeMode[];
  /** false: no Continue in terminal (terminal() throws, and the screens don't offer it). Default true. */
  terminal?: boolean;
  /** true: every chat works in `folder`; a screen can't start one anywhere else. */
  lockFolder?: boolean;
  /** The line an empty chat shows under its heading, in place of the package's ("with your skills, CLAUDE.md files and MCP servers"). */
  intro?: string;
  /** How much of the work the screens show: "full" (every tool row, the default) or "conversational" (only what's said). */
  verbosity?: ChatVerbosity;
  /** Who answers asks, for what Claude is told when one is denied or cut short: "The user". */
  person?: string;
  /** Said after "<folder> doesn't exist." when a chat's folder is gone. */
  folderHint?: string;
  /** The file the chats are saved in, under dataDir: "claude-chats.json". */
  file?: string;
  /** An older file to read once when `file` isn't there (Benhäus's one-chat claude-chat.json). */
  legacyFile?: string;
  /** Where kept images go: dataDir/chat-images. */
  imagesDir?: string;
  /** Where files a screen uploads go: dataDir/chat-files. */
  filesDir?: string;
  /** Measuring and scaling images for thumbnails and over-size sends (electron/main's nativeImageTools). */
  imageTools?: ImageTools;
  /**
   * A few words for what a chat is about, from its first message (a quick model's summary). The chat is called by that
   * message's first line until it answers, and keeps it if this throws, gives nothing, or the person named the chat
   * meanwhile. Not asked about a message short enough to be its own name. Left out: the first line stays.
   */
  nameChat?: (text: string) => Promise<string | undefined>;
  /** Chats a screen holds open elsewhere (a tab of their own), so a blank one isn't dropped as spare. */
  held?: () => Iterable<string>;
  /** An ask or a finished reply while the person is away (undefined: clear that chat's notices). */
  notify?: (notice: ChatNotice | undefined, chat: ChatState, chats: number) => void;
  /** Continue in terminal: opens Claude Code in a terminal. Default: Windows Terminal or cmd on Windows, Terminal on a Mac. */
  openTerminal?: (folder: string, command: string) => void;
  /** The environment a session starts with; given the host's, with the app's id set and Claude Code's own session variables gone. */
  env?: (env: Record<string, string | undefined>) => Record<string, string | undefined>;
  /** A chat off screen this long, with no turn for as long, lets its process go: 5 minutes. */
  unseenMs?: number;
  /** One on screen lets it go after this long with nothing said: 30 minutes. */
  idleMs?: number;
  /**
   * The app's Claude Code sign-in, in place of Claude Code's own /login (which only a terminal can run): /login typed
   * in a chat (or sent from a phone, or over the app's MCP) runs it, and the / menu lists it. It resolves with a line
   * for the chat ("Signed in as …") and calls restartStopped() once Claude Code is in, as the app's own Sign in does.
   */
  signIn?: () => Promise<string | void>;
  /** The same for /logout: the app's Sign out, which calls dropSessions(). */
  signOut?: () => Promise<string | void>;
}

/** What a chat stopped for want of a login shows when Claude Code's own words are missing. */
const NOT_SIGNED_IN = "Not logged in · Please run /login";
/** A message that failed for want of a login goes again once Claude Code is signed in, if it failed this recently. */
const RETRY_MS = 30 * 60_000;
/** A first message this short is its chat's name as it is. */
const NAMES_ITSELF = 24;

/** `turn`: when the turn it was on began, while one is (what resumeInterrupted picks up after a restart); `resumed`: that turn was itself one picked up so. */
type SavedChat = { approvalPolicy?: ChatSettings["approvalPolicy"]; effort?: ChatSettings["effort"]; agent?: string; id: string; title?: string; about?: string; context?: string; sessionId?: string; folder: string; model?: string; mode?: ClaudeMode; turn?: string; resumed?: boolean };
type AgentRecord = { approvalPolicy?: ChatSettings["approvalPolicy"]; effort?: ChatSettings["effort"]; agent: string; id: string; folder: string; title: string; model: string; updated: string };
type Saved = { history?: Record<string, AgentRecord>; current?: string; chats: SavedChat[]; picked?: { model?: string; mode?: ClaudeMode } };
type MediaType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

/** The person's messages, as the async iterable query() reads its prompts from. */
class Inbox implements AsyncIterable<SdkUserMessage> {
  private queued: SdkUserMessage[] = [];
  private waiting?: (r: IteratorResult<SdkUserMessage>) => void;
  private closed = false;

  pending() { return this.queued.length; }

  push(content: Said) {
    const m: SdkUserMessage = { type: "user", message: { role: "user", content }, parent_tool_use_id: null };
    const w = this.waiting;
    this.waiting = undefined;
    if (w) w({ value: m, done: false });
    else this.queued.push(m);
  }

  close() {
    this.closed = true;
    this.waiting?.({ value: undefined, done: true });
    this.waiting = undefined;
  }

  [Symbol.asyncIterator](): AsyncIterator<SdkUserMessage> {
    return {
      next: () => {
        const m = this.queued.shift();
        if (m) return Promise.resolve({ value: m, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((r) => (this.waiting = r));
      },
    };
  }
}

type Pending = { ask: ChatAsk; input: Record<string, unknown>; suggestions?: unknown[]; resolve: (r: PermissionResultLike) => void };
/**
 * A session's slash commands for the / menu: one row a name (Claude Code's own when another shares it, as /name
 * runs that one), leaving out the internal ones (__name) and those only a terminal can use.
 */
function menuCommands(list: SlashCommandLike[], terminalOnly: ReadonlySet<string>): ChatCommand[] {
  const own = new Set(list.filter((x) => x.builtin).map((x) => x.name));
  const seen = new Set<string>();
  const out: ChatCommand[] = [];
  for (const x of list) {
    if (!x.name || x.name.startsWith("_") || terminalOnly.has(x.name) || seen.has(x.name) || (own.has(x.name) && !x.builtin)) continue;
    seen.add(x.name);
    out.push({ name: x.name, description: x.description ?? "", ...(x.argumentHint ? { hint: x.argumentHint } : {}), ...(x.aliases?.length ? { aliases: x.aliases } : {}), ...(x.builtin ? { builtin: true } : {}) });
  }
  return out;
}

/** How long a background job that ended stays shown, saying how it went. */
const JOB_LINGER_MS = 8_000;
/** A job's kind when it's one of the session's crons (a wakeup, a recurring task): scheduled, not running. */
export const SCHEDULED = "scheduled";
const MAX_JOB_PATHS = 12;

/** Absolute paths in some text (a prompt, a command): Windows' (D:\\x, D:/x) and POSIX ones under a home or a usual root, with forward slashes. */
export function pathsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?<![\w/])([A-Za-z]:[\\/][^\s"'`<>|*?,;()\[\]]*|\/(?:Users|home|opt|srv|var|tmp|mnt|Volumes)\/[^\s"'`<>|*?,;()\[\]]+)/g)) {
    const p = m[1].replace(/\\/g, "/").replace(/[.:]+$/, "");
    if (p.length > 3) out.push(p);
  }
  return out;
}

/** A block waiting for its answer: `finish` ends the call waiting on it. */
type PendingBlock = { block: ChatBlock; finish: (o: BlockOutcome) => void; timer?: ReturnType<typeof setTimeout> };

/** One chat: its conversation, and the session behind it while one is up. */
type Chat = {
  id: string;
  title?: string;
  state: Omit<ChatState, "id" | "title" | "asks" | "blocks">;
  asks: Map<string, Pending>;
  /** Blocks waiting for an answer, by their tool call's id. */
  blocks: Map<string, PendingBlock>;
  session?: { q: QueryLike; inbox: Inbox };
  starting?: Promise<void>;
  /** Bumped whenever the session is let go, so a start still on its way gives up. */
  gen: number;
  preferenceResolved?: boolean;
  /** Messages sent before the session was up; they go in once it is. */
  early: Said[];
  /** The last message that went to Claude, as sent. */
  lastSent?: Said;
  /** The turn's reply said Claude Code isn't signed in (authentication_failed): its result stops the chat. */
  authFailed?: boolean;
  /** The message that failed for want of a login, sent again by restartStopped() once Claude Code is in. */
  retry?: { said: Said; at: number };
  /** The page it was started from, for Claude, until the first message takes it along. */
  context?: string;
  /** The model the last reply came from, for the divider when the next one's differs. */
  replyModel?: string;
  /** Stop was pressed: the turn's error result is the stop, not a failure. */
  stopping: boolean;
  /** The reply being written, as it streams. */
  stream: string;
  /** How much of it the screens have. */
  streamSent: number;
  streamTimer?: ReturnType<typeof setTimeout>;
  stderr: string[];
  /** When its last turn ended or its session came up. */
  idleSince: number;
  /** When a screen last said it shows this chat (seen(), about once a minute while it does). */
  seenAt: number;
  /** The rows the screens have: each "chat" event carries what changed since. */
  sent: ChatItem[];
  /** Its conversation so far has been read from the transcript (or it has none). */
  loaded: boolean;
  loading?: Promise<void>;
  /** A terminal had it (Continue in terminal): the transcript is read again when its session next starts. */
  stale: boolean;
  /** Its session's slash commands, as it last said; read again with its next session. */
  commands?: SlashCommandLike[];
  /** When the turn it's on began (saved, so a restart can tell it was cut off). */
  turnSince?: number;
  /** The app's last run ended while it was on a turn begun then: resumeInterrupted's to pick up. */
  cutOff?: number;
  /** The turn it's on was picked up after a restart; cut off again, it isn't picked up a second time. */
  turnResumed: boolean;
  /** The folders each background job works in (from its prompt and its own tool calls), by task id. */
  jobPaths: Map<string, string[]>;
  /** Which job a tool call started (task_started's tool_use_id), so a subagent's own calls say where it works. */
  jobOf: Map<string, string>;
  /** A message waiting on the app's augment: the ones sent after it wait behind it, so they reach Claude in order. */
  queue?: Promise<unknown>;
};

export class ChatHost {
  private readonly chats = new Map<string, Chat>();
  /** The chat shown. */
  private current = "";
  private models: ChatsState["models"] = [];
  /** The commands Claude Code says only a terminal can use (its init message): left out of the / menu. */
  private terminalOnly = new Set<string>();
  private history = new Map<string, AgentRecord>();
  private picked: Saved["picked"] = {};
  private readonly listeners = new Set<(e: ClaudeEvent) => void>();
  /** The chats the screens have had whole: a list change sends only the others. */
  private readonly announced = new Set<string>();
  private seq = 0;
  private readonly timers: ReturnType<typeof setTimeout>[] = [];
  private readonly file: string;
  private readonly context: ReturnType<typeof contextWrapper>;
  private readonly from: ReturnType<typeof fromWrapper>;
  private readonly rows: ReturnType<typeof rowMaker>;
  readonly images: ImageStore;
  readonly files: FileStore;

  constructor(private readonly opts: ChatHostOptions) {
    this.file = join(opts.dataDir, opts.file ?? "claude-chats.json");
    this.images = new ImageStore(opts.imagesDir ?? join(opts.dataDir, "chat-images"), opts.imageTools);
    this.files = new FileStore(opts.filesDir ?? join(opts.dataDir, "chat-files"));
    this.context = contextWrapper(opts.contextTag ?? "app-context");
    this.from = fromWrapper(opts.fromTag ?? "sent-from");
    this.rows = rowMaker((s) => this.images.keepBlock(s), this.context.strip, this.from.read, this.context.read);
    const saved = this.readSaved();
    this.history = new Map(Object.entries(saved.history ?? {}));
    this.picked = saved.picked ?? {};
    const d = this.defaults();
    // A chat saved before chats had their own model ran on the default one.
    for (const c of saved.chats) this.chats.set(c.id, this.makeChat({ ...c, model: c.model ?? d.model, mode: this.fitMode(c.mode ?? d.mode), folder: this.opts.lockFolder ? d.folder : c.folder }));
    this.current = saved.current && this.chats.has(saved.current) ? saved.current : ([...this.chats.keys()].at(-1) ?? "");
    if (!this.chats.size) this.addChat();
    // No screen is up yet: each reads them all whole (state()) when it is.
    for (const id of this.chats.keys()) this.announced.add(id);
    const idle = setInterval(() => this.letIdleGo(), 60_000);
    // Images no chat has shown in a month go, a while after the start.
    const prune = setTimeout(() => void this.images.prune().catch(() => undefined), 5 * 60_000);
    idle.unref?.();
    prune.unref?.();
    this.timers.push(idle, prune);
  }

  /* -------------------------------------------------------------- events */

  /** Every change the screens need: the list, one chat, a reply streaming. Returns the unsubscribe. */
  on(listener: (e: ClaudeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private emit(e: ClaudeEvent) {
    for (const l of this.listeners) {
      try {
        l(e);
      } catch {
        // A screen that's gone doesn't stop the others hearing.
      }
    }
  }

  /* --------------------------------------------------------------- state */

  private nextId = () => `c${Date.now().toString(36)}${(++this.seq).toString(36)}`;

  private defaults(): { folder: string; model: string; mode: ClaudeMode } {
    const o = this.opts;
    return {
      folder: val(o.folder),
      model: o.model !== undefined ? val(o.model) : (this.picked?.model ?? ""),
      mode: this.fitMode(o.mode !== undefined ? val(o.mode) : (this.picked?.mode ?? "default")),
    };
  }

  /** Whether a chat may be in this mode (the host's `modes`). */
  private allows = (mode: ClaudeMode) => !this.opts.modes?.length || this.opts.modes.includes(mode);
  /** The mode, or the first allowed one when it isn't. */
  private fitMode = (mode: ClaudeMode): ClaudeMode => (this.allows(mode) ? mode : this.opts.modes![0]);

  /** What the screens may offer. */
  private limits = (): ChatLimits => ({
    ...(this.opts.agents?.length ? { agents: [
      { id: "claude", name: "Claude Code", policy: "" },
      ...this.opts.agents.map(({ id, name, policy }) => ({ id, name, policy })),
    ] } : {}),
    modes: this.opts.modes?.length ? [...this.opts.modes] : undefined,
    past: this.opts.pastChats !== "none",
    terminal: this.opts.terminal !== false,
  });

  /** What the voice can do, for the screens; nothing without one. */
  private voiceCan = (): ChatVoice | undefined => {
    const v = this.opts.voice;
    return v?.transcribe || v?.speak ? { listen: Boolean(v.transcribe), speak: Boolean(v.speak) } : undefined;
  };

  private readJson(path: string): unknown {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return undefined;
    }
  }

  private readSaved(): Saved {
    const saved = this.readJson(this.file) as Saved | undefined;
    if (saved?.chats) return saved;
    if (!this.opts.legacyFile) return { chats: [] };
    const old = this.readJson(join(this.opts.dataDir, this.opts.legacyFile)) as { sessionId?: string; folder?: string; model?: string } | undefined;
    return old?.sessionId && old.folder ? { chats: [{ id: this.nextId(), sessionId: old.sessionId, folder: old.folder, model: old.model }] } : { chats: [] };
  }

  private stateOf = (c: Chat): ChatState => ({ id: c.id, title: c.title ?? "New chat", ...c.state, asks: [...c.asks.values()].map((p) => p.ask), blocks: [...c.blocks.values()].map((p) => p.block) });

  private shown = (): Chat => this.chats.get(this.current) ?? [...this.chats.values()][0] ?? this.addChat();

  /** A chat by its id or title; the one shown without either. */
  private find(ref?: string): Chat {
    if (!ref) return this.shown();
    const c = this.chats.get(ref) ?? [...this.chats.values()].find((x) => x.title?.toLowerCase() === ref.toLowerCase());
    if (!c) throw new Error(`No chat ${ref}.`);
    return c;
  }

  chatState = (ref?: string): ChatState => this.stateOf(this.find(ref));

  /** Every chat whole, with the replies being written: what a screen reads when it comes up. */
  state(): ChatsState {
    const now = this.shown().id;
    const streams = Object.fromEntries([...this.chats.values()].filter((c) => c.stream).map((c) => [c.id, c.stream]));
    return { current: now, chats: [...this.chats.values()].map(this.stateOf), models: this.models, streams, limits: this.limits(), intro: this.opts.intro, verbosity: this.opts.verbosity, voice: this.voiceCan() };
  }

  private save() {
    const list: SavedChat[] = [...this.chats.values()].map((c) => {
      const turn = c.turnSince ?? c.cutOff;
      const { agent, sessionId, folder, pickedModel } = c.state;
      if (agent && sessionId && c.title && (turn || c.state.items.length) && this.opts.pastChats !== "none") {
        const key = agent + ":" + sessionId;
        const old = this.history.get(key);
        if (!old || old.title !== c.title || old.model !== pickedModel || old.approvalPolicy !== c.state.approvalPolicy || old.effort !== c.state.effort || turn) {
          this.history.set(key, { agent, id: sessionId, title: c.title, folder, model: pickedModel, approvalPolicy: c.state.approvalPolicy, effort: c.state.effort, updated: new Date().toISOString() });
        }
      }
      return { id: c.id, agent: c.state.agent, approvalPolicy: c.state.approvalPolicy, effort: c.state.effort, title: c.title, about: c.state.about, context: c.context, sessionId: agent && !c.state.items.length && !turn && c.loaded && !this.history.has(agent + ":" + sessionId) ? undefined : sessionId, folder, model: pickedModel, mode: c.state.mode, ...(turn ? { turn: new Date(turn).toISOString(), ...(c.turnResumed ? { resumed: true } : {}) } : {}) };
    });
    try {
      mkdirSync(this.opts.dataDir, { recursive: true });
      writeFileSync(this.file, JSON.stringify({ history: this.history.size ? Object.fromEntries(this.history) : undefined, current: this.current, chats: list, picked: this.picked } satisfies Saved, null, 2), "utf8");
    } catch {
      // Kept in memory; saved with the next change.
    }
  }

  /** One chat changed: everything but its rows, and of its rows only what changed since the screens last heard. */
  private changed(c: Chat) {
    const { items, ...rest } = this.stateOf(c);
    this.emit({ type: "chat", payload: { ...rest, ...diffItems(c.sent, items) } satisfies ChatPatch });
    c.sent = items;
  }

  /** The list as it is, with only the chats the screens haven't had yet whole. */
  private emitList() {
    const now = this.shown().id;
    const fresh = [...this.chats.values()].filter((c) => !this.announced.has(c.id));
    for (const c of fresh) {
      this.announced.add(c.id);
      c.sent = c.state.items;
    }
    this.emit({ type: "chats", payload: { current: now, ids: [...this.chats.keys()], chats: fresh.map(this.stateOf), models: this.models, limits: this.limits(), intro: this.opts.intro, verbosity: this.opts.verbosity, voice: this.voiceCan() } satisfies ChatsPatch });
  }

  /** Chats came or went, or another is shown. */
  private listChanged() {
    this.save();
    this.emitList();
  }

  private set(c: Chat, patch: Partial<Chat["state"]>) {
    c.state = { ...c.state, ...patch };
    this.changed(c);
  }

  private push(c: Chat, ...items: ChatItem[]) {
    this.set(c, { items: [...c.state.items, ...items].slice(-MAX_ITEMS) });
  }

  private note = (c: Chat, text: string, error?: boolean) => this.push(c, { kind: "note", id: this.nextId(), text, error });

  /** The reply being written, to the screens at most every 50 ms, as what it grew by since they last heard (or from its start, once it starts again). */
  private setStream(c: Chat, text: string, now = false) {
    if (!text.startsWith(c.stream)) c.streamSent = 0;
    c.stream = text;
    const send = () => {
      const at = Math.min(c.streamSent, c.stream.length);
      c.streamSent = c.stream.length;
      this.emit({ type: "stream", payload: { id: c.id, at, text: c.stream.slice(at) } satisfies ChatStreamDelta });
    };
    if (now) {
      clearTimeout(c.streamTimer);
      c.streamTimer = undefined;
      send();
    } else
      c.streamTimer ??= setTimeout(() => {
        c.streamTimer = undefined;
        send();
      }, 50);
  }

  /** A chat's name on its chip: its first message's first line, unless it was given one. */
  private titleFrom(c: Chat, text?: string) {
    if (c.title || !text) return;
    const line = firstLine(text, 60);
    if (line) c.title = line;
  }

  /** The app's summary of its first message in place of that message's first line (nameChat), once it comes. */
  private nameFrom(c: Chat, text?: string) {
    const said = text?.trim() ?? "";
    const stand = c.title;
    if (!this.opts.nameChat || !stand || said.length <= NAMES_ITSELF) return;
    void (async () => this.opts.nameChat!(said))().then(
      (name) => {
        const title = firstLine(name ?? "", 60);
        // Named by the person meanwhile, or closed: theirs stands.
        if (!title || c.title !== stand || this.chats.get(c.id) !== c) return;
        c.title = title;
        this.changed(c);
        this.save();
      },
      () => undefined,
    );
  }

  /** Nothing's been said in it. */
  private blank = (c: Chat) => !c.state.items.length && !c.early.length && !c.queue && !c.state.sessionId && c.state.status !== "working";

  /** Blank chats nothing holds: the next new one or a switch away doesn't keep them. */
  private spares(): Chat[] {
    const held = new Set(this.opts.held?.() ?? []);
    return [...this.chats.values()].filter((c) => this.blank(c) && !held.has(c.id));
  }

  private makeChat(o: SavedChat & { model: string; mode: ClaudeMode }): Chat {
    return {
      id: o.id,
      title: o.title,
      state: { ...(o.agent ? { agent: o.agent, approvalPolicy: o.approvalPolicy, effort: o.effort } : {}), status: "off", about: o.about, folder: o.folder, sessionId: o.sessionId, pickedModel: o.model, model: o.model || undefined, mode: o.mode, items: [] },
      asks: new Map(),
      blocks: new Map(),
      gen: 0,
      early: [],
      context: o.context,
      stopping: false,
      stream: "",
      streamSent: 0,
      stderr: [],
      jobPaths: new Map(),
      jobOf: new Map(),
      idleSince: Date.now(),
      seenAt: 0,
      sent: [],
      loaded: !o.sessionId,
      stale: false,
      cutOff: o.turn ? Date.parse(o.turn) || undefined : undefined,
      turnResumed: Boolean(o.resumed),
    };
  }

  /** A new chat at the end of the chips, in the default folder, mode and model unless given one. It's the one shown. */
  private addChat(o: { agent?: string; approvalPolicy?: ChatSettings["approvalPolicy"]; effort?: ChatSettings["effort"]; model?: string; title?: string; about?: string; folder?: string } = {}): Chat {
    const d = this.defaults();
    const agent = o.agent === "claude" ? undefined : o.agent;
    if (agent && !this.opts.agents?.some(a => a.id === agent)) throw new Error("Unknown chat agent.");
    const c = this.makeChat({ id: this.nextId(), agent, approvalPolicy: o.approvalPolicy, effort: o.effort, title: o.title, about: o.about, folder: this.opts.lockFolder ? d.folder : (o.folder ?? d.folder), model: o.model ?? (agent ? "" : d.model), mode: agent ? "default" : d.mode });
    c.preferenceResolved = o.agent !== undefined || o.model !== undefined;
    this.chats.set(c.id, c);
    this.current = c.id;
    return c;
  }

  /** Ends a chat's session and takes it off, with its notices. */
  private drop(c: Chat) {
    this.closeSession(c);
    this.notify(c);
    this.chats.delete(c.id);
    this.announced.delete(c.id);
  }

  /**
   * A chat whose session has sat with no turn lets its process go: off screen
   * for unseenMs, or on screen for idleMs. It picks back up from the transcript
   * at its next message. With `all` (the app is asleep or hidden), every chat
   * that isn't on a turn or waiting on an answer goes.
   */
  letIdleGo(all = false) {
    const now = Date.now();
    const unseen = this.opts.unseenMs ?? 5 * 60_000;
    const idleMs = this.opts.idleMs ?? 30 * 60_000;
    for (const c of this.chats.values()) {
      // A background job dies with its session, so a chat running one keeps it, asleep or not.
      if (!c.session || c.state.status !== "ready" || c.asks.size || c.blocks.size || c.state.jobs?.some((j) => !j.ended)) continue;
      const idle = now - c.idleSince;
      if (all || idle > idleMs || (idle > unseen && now - c.seenAt > unseen)) {
        this.closeSession(c);
        this.set(c, { status: "off" });
      }
    }
  }

  /**
   * A screen shows these chats: it says so as one comes into view and about
   * once a minute while it stays. Each reads its conversation so far from its
   * transcript if it hasn't, and its session, if one is up, isn't let go as unseen.
   */
  seen(ids: string | string[]): void {
    const now = Date.now();
    for (const id of [ids].flat()) {
      const c = this.chats.get(id);
      if (!c) continue;
      c.seenAt = now;
      void this.loadHistory(c);
    }
  }

  /** A chat's conversation so far, read from the end of its transcript once (and again when its session starts after a terminal had it). */
  private loadHistory(c: Chat): Promise<void> {
    const sessionId = c.state.sessionId;
    if (c.loaded || !sessionId) return Promise.resolve();
    if (!c.loading) {
      const agent = this.opts.agents?.find(a => a.id === c.state.agent);
      const p: Promise<void> = (c.state.agent
        ? agent ? agent.history(sessionId).then(transcript) : Promise.resolve([])
        : transcriptTail(sessionId, c.state.folder, TAIL_ENTRIES))
        .then((history) => {
          if (c.state.sessionId !== sessionId || !this.chats.has(c.id)) return;
          c.loaded = true;
          if (!history.length) return;
          // What was sent meanwhile isn't in the transcript yet.
          const sent = c.early.length ? c.state.items.filter((i) => i.kind === "you").slice(-c.early.length) : [];
          const items = [...this.rows.fromTranscript(history), ...sent];
          c.replyModel ??= this.rows.lastModel(history);
          if (!c.title) {
            this.titleFrom(c, items.find((i) => i.kind === "you")?.text);
            this.save();
          }
          this.set(c, { items });
        })
        .catch(() => {
          c.loaded = true;
        })
        .finally(() => {
          if (c.loading === p) c.loading = undefined;
        });
      c.loading = p;
    }
    return c.loading;
  }

  /* ------------------------------------------------------------- messages */

  private take(c: Chat, m: SdkMessage) {
    switch (m.type) {
      case "system":
        if (m.subtype === "init") {
          if (Array.isArray(m.terminal_slash_commands)) this.terminalOnly = new Set(m.terminal_slash_commands);
          this.set(c, { sessionId: m.session_id, model: m.model, mode: m.permissionMode });
          this.save();
        } else if (m.subtype === "commands_changed" && Array.isArray(m.commands)) c.commands = m.commands;
        else if (m.subtype === "background_tasks_changed" && Array.isArray(m.tasks)) this.jobsNow(c, m.tasks);
        else if (m.subtype === "task_started") this.jobStarted(c, m);
        else if (m.subtype === "task_progress") this.jobProgress(c, m);
        else if (m.subtype === "task_notification") this.jobEnded(c, m.task_id, m.status, m.summary); else if (m.subtype === "status") this.set(c, { activity: m.status === "compacting" ? "Compacting the conversation" : undefined, ...(m.permissionMode ? { mode: m.permissionMode } : {}) });
        else if (m.subtype === "compact_boundary") this.note(c, "Earlier messages were compacted to make room.");
        else if (m.subtype === "api_retry") this.set(c, { activity: `Retrying, attempt ${m.attempt} of ${m.max_retries}` });
        return;
      case "stream_event": {
        if (m.parent_tool_use_id) return;
        const ev = m.event;
        if (ev?.type === "content_block_delta" && ev.delta?.type === "text_delta") this.setStream(c, c.stream + ev.delta.text);
        else if (ev?.type === "message_start") {
          // A turn Claude Code started by itself (a background job ended, and Claude carries on) is working all the same.
          if (c.state.status === "ready") {
            c.turnSince = Date.now();
            this.save();
            this.set(c, { status: "working" });
          }
          this.setStream(c, "", true);
        }
        return;
      }
      case "assistant": {
        if (m.parent_tool_use_id) return this.jobWorks(c, m.parent_tool_use_id, m.message?.content);
        // Not signed in: the "reply" is Claude Code's "Not logged in · Please run /login", not Claude's. The result
        // that follows stops the chat, which then offers the app's Sign in (signedOut).
        if (m.error === "authentication_failed") return void (c.authFailed = true);
        const model = this.rows.modelOf(m.message);
        const items = [...this.rows.switched(m.uuid, c.replyModel, model), ...this.rows.assistantItems(m.uuid, m.message?.content, "running")];
        c.replyModel = model ?? c.replyModel;
        if (items.some((i) => i.kind === "claude")) this.setStream(c, "", true);
        // Web search's results come in the same message as its call.
        if (items.length) this.set(c, { items: this.rows.withResults([...c.state.items, ...items], m.message?.content, new Date().toISOString()).slice(-MAX_ITEMS) });
        if (m.error) this.note(c, `Claude Code: ${m.error}`, true);
        return;
      }
      case "user":
        if (!m.parent_tool_use_id) this.set(c, { items: this.rows.withResults(c.state.items, m.message?.content, new Date().toISOString()) });
        return;
      case "result": {
        const failure = m.subtype !== "success" ? (m.errors ?? []).join("\n") : m.is_error ? m.result : undefined;
        if (!c.stopping && (c.authFailed || needsSignIn(failure))) return this.signedOut(c, failure?.trim() || NOT_SIGNED_IN);
        // A reply cut off by Stop keeps what it had written.
        if (c.stopping && c.stream.trim()) this.push(c, { kind: "claude", id: this.nextId(), text: c.stream });
        this.setStream(c, "", true);
        c.idleSince = Date.now();
        const queued: number = m.queued_turn_count ?? 0;
        this.settleBlocks(c, "The turn ended.");
        // A stopped turn leaves its tools without results, and its blocks without answers.
        const items = c.state.items.map((i) =>
          i.kind !== "tool" ? i : { ...i, state: i.state === "running" ? ("done" as const) : i.state, ...(i.block?.state === "waiting" ? { block: settled(i.block, expiredOutcome("The turn ended without an answer.")) } : {}) },
        );
        this.set(c, { status: queued ? "working" : "ready", activity: undefined, items });
        if (!queued) {
          c.turnSince = undefined;
          c.turnResumed = false;
          this.save();
        }
        if (c.stopping) {
          c.stopping = false;
          this.note(c, "Stopped.");
        } else if (m.subtype !== "success") this.note(c, (m.errors ?? []).join("\n") || "The turn stopped early.", true);
        else if (m.is_error) this.note(c, m.result || "Claude Code hit an error.", true);
        else if (!queued) {
          const last = [...c.state.items].reverse().find((i) => i.kind === "claude");
          this.notify(c, { kind: "info", title: c.state.agent ? "Your agent replied" : "Claude replied", detail: last?.kind === "claude" ? last.text.slice(0, 160) : undefined });
        }
        return;
      }
    }
  }

  /* -------------------------------------------------------------- session */

  /** The environment a session gets: the app's id set, and none of a Claude Code shell or Electron-as-Node it may have been started from. */
  env(): Record<string, string | undefined> {
    const env: Record<string, string | undefined> = { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: this.opts.app };
    for (const k of ["ELECTRON_RUN_AS_NODE", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"]) delete env[k];
    return this.opts.env ? this.opts.env(env) : env;
  }

  private who = () => this.opts.person ?? "The user";

  private blocksOn = () => this.opts.blocks !== false;

  /**
   * A block waits for its answer: on its chat (the screens answer it with
   * reply(), or words typed in the box), until it's answered, the turn stops,
   * the session goes, its call is cancelled or `timeoutS` runs out.
   */
  private waitBlock(c: Chat, block: ChatBlock, signal?: AbortSignal, timeoutS?: number): Promise<BlockOutcome> {
    return new Promise((resolve) => {
      const p: PendingBlock = { block, finish: resolve };
      if (timeoutS) {
        const mins = Math.round(timeoutS / 60);
        p.timer = setTimeout(() => this.settleBlock(c, block.id, expiredOutcome(`No answer after ${timeoutS < 90 ? `${Math.round(timeoutS)} seconds` : `${mins} minute${mins === 1 ? "" : "s"}`}.`)), timeoutS * 1000);
      }
      signal?.addEventListener("abort", () => this.settleBlock(c, block.id, expiredOutcome("Cancelled.")), { once: true });
      c.blocks.set(block.id, p);
      // Its row (the call's own) carries the block as it was checked here.
      this.set(c, { items: c.state.items.map((i) => (i.kind === "tool" && i.id === block.id ? { ...i, block } : i)) });
      this.notify(c, { kind: "needs", title: "Claude is waiting for you", detail: block.title ?? "Something to answer in the chat" });
    });
  }

  /** A waiting block ends: its call gets the outcome, and its row shows it. */
  private settleBlock(c: Chat, id: string, o: BlockOutcome) {
    const p = c.blocks.get(id);
    if (!p) return;
    c.blocks.delete(id);
    clearTimeout(p.timer);
    p.finish(o);
    this.set(c, { items: c.state.items.map((i) => (i.kind === "tool" && i.id === id ? { ...i, block: settled(i.block ?? p.block, o) } : i)) });
    if (!c.asks.size && !c.blocks.size) this.notify(c);
  }

  private settleBlocks(c: Chat, reason: string) {
    for (const id of [...c.blocks.keys()]) this.settleBlock(c, id, expiredOutcome(reason));
  }

  /** The newest await_feedback row still running with no block waiting on it: whose call it is when the SDK didn't say. */
  private unclaimed(c: Chat): string | undefined {
    for (let i = c.state.items.length - 1; i >= 0; i--) {
      const it = c.state.items[i];
      if (it.kind === "tool" && it.name === BLOCK_TOOL_NAME && it.state === "running" && !c.blocks.has(it.id)) return it.id;
    }
    return undefined;
  }

  /** await_feedback's handler: the spec checked (what's wrong goes back to Claude), then the wait, then the outcome as JSON. */
  private async runBlock(c: Chat, args: Record<string, unknown>, extra: unknown): Promise<ToolResultLike> {
    let spec: BlockSpec;
    try {
      spec = checkSpec(args);
    } catch (e) {
      return { content: [{ type: "text", text: (e as Error).message }], isError: true };
    }
    const x = (extra ?? {}) as { _meta?: Record<string, unknown>; signal?: AbortSignal };
    const said = x._meta?.["claudecode/toolUseId"];
    const id = (typeof said === "string" && said) || this.unclaimed(c) || this.nextId();
    // Put up to look at: on its row as shown, and the call goes on at once.
    if (args.wait === false || isDisplayKind(spec.kind)) {
      const block: ChatBlock = { ...spec, id, state: "shown" };
      this.set(c, { items: c.state.items.map((i) => (i.kind === "tool" && i.id === id ? { ...i, block } : i)) });
      return { content: [{ type: "text", text: outcomeText(shownOutcome) }] };
    }
    const timeoutS = typeof args.timeoutS === "number" && args.timeoutS > 0 ? args.timeoutS : undefined;
    const o = await this.waitBlock(c, { ...spec, id, state: "waiting" }, x.signal, timeoutS);
    return { content: [{ type: "text", text: outcomeText(o) }] };
  }

  /** The block tool's server, for one chat's session; undefined when the SDK can't host one (or zod isn't there). */
  private async blockServer(c: Chat, sdk: AgentSdk): Promise<unknown> {
    if (!this.blocksOn() || !sdk.createSdkMcpServer || !sdk.tool) return undefined;
    let z: ZodLike;
    try {
      z = (await import("zod")).z as unknown as ZodLike;
    } catch {
      return undefined;
    }
    const t = sdk.tool(BLOCK_TOOL, BLOCK_TOOL_DESCRIPTION, blockToolShape(z), (args: Record<string, unknown>, extra: unknown) => this.runBlock(c, args, extra), {
      alwaysLoad: true,
      annotations: { title: "Ask in the chat", readOnlyHint: true, openWorldHint: false },
    });
    return sdk.createSdkMcpServer({ name: BLOCK_SERVER, version: "1.0.0", tools: [t], alwaysLoad: true });
  }

  /** AskUserQuestion as a questions block: answered, its answers go back as the tool's input; cut short, it's denied with why. */
  private askQuestions(c: Chat, input: Record<string, unknown>, o: Parameters<CanUseToolLike>[2]): Promise<PermissionResultLike> | undefined {
    const block = questionsBlock(o.toolUseID, input);
    if (!block) return undefined;
    return this.waitBlock(c, block, o.signal).then((out): PermissionResultLike => ("answered" in out ? { behavior: "allow", updatedInput: { ...input, answers: questionAnswers(block, out) } } : { behavior: "deny", message: "expired" in out ? out.reason : "No answer." }));
  }

  private canUseTool =
    (c: Chat): CanUseToolLike =>
    (tool, input, o) =>
      (tool === ASK_TOOL && this.blocksOn() ? this.askQuestions(c, input, o) : undefined) ??
      new Promise((resolve) => {
        const id = o.toolUseID;
        const ask: ChatAsk = {
          id,
          tool,
          title: o.title ?? `Claude wants to use ${tool}`,
          sub: o.description ?? o.decisionReason,
          detail: detailOf(input, 4000),
          canAlways: !o.suppressAlwaysAllowRule,
        };
        // No rule suggested (MCP tools, mostly): Always allow is then the whole tool for the rest of the session.
        const suggestions = o.suggestions?.length ? o.suggestions : [{ type: "addRules", rules: [{ toolName: tool }], behavior: "allow", destination: "session" }];
        c.asks.set(id, { ask, input, suggestions, resolve });
        o.signal.addEventListener(
          "abort",
          () => {
            if (!c.asks.delete(id)) return;
            resolve({ behavior: "deny", message: "Cancelled." });
            this.changed(c);
          },
          { once: true },
        );
        this.changed(c);
        this.notify(c, { kind: "needs", title: "Claude is waiting for you", detail: ask.title });
      });

  /** Starts a chat's session if it isn't running: as a message is typed to a chat that's off (so it's warm by the time it's sent), and Start again. */
  async start(ref?: string): Promise<ChatState> {
    const c = this.find(ref);
    await this.startChat(c);
    return this.stateOf(c);
  }

  private startChat(c: Chat): Promise<void> {
    if (c.session) return Promise.resolve();
    if (!c.starting) {
      const p: Promise<void> = this.open(c).finally(() => {
        if (c.starting === p) c.starting = undefined;
      });
      c.starting = p;
    }
    return c.starting;
  }

  private systemAppend(): string | undefined {
    const parts = [
      this.opts.systemPrompt !== undefined ? val(this.opts.systemPrompt) : "",
      this.opts.imagesNote === false ? "" : (this.opts.imagesNote ?? IMAGES_NOTE),
      !this.blocksOn() || this.opts.blocksNote === false ? "" : (this.opts.blocksNote ?? BLOCKS_NOTE),
    ];
    const text = parts.filter((p) => p.trim()).join(" ");
    return text || undefined;
  }

  private async open(c: Chat, fresh = false) {
    const g = c.gen;
    if (this.opts.preferredAgent && !c.state.sessionId && !c.preferenceResolved) {
      try {
        const picked = await this.opts.preferredAgent();
        if (g !== c.gen) return;
        if (picked) {
          const agent = picked.agent === "claude" ? undefined : picked.agent;
          if (agent && !this.opts.agents?.some(a => a.id === agent)) throw new Error("Selected agent is unavailable in this app.");
          this.set(c, { agent, approvalPolicy: picked.approvalPolicy, effort: picked.effort, pickedModel: picked.model || "", model: picked.model, ...(agent ? { mode: "default" as const } : {}) });
        }
        c.preferenceResolved = true;
      } catch (e) {
        if (g === c.gen) this.set(c, { status: "error", error: String((e as Error).message) });
        return;
      }
    }
    const { folder } = c.state;
    const resume = fresh ? undefined : c.state.sessionId;
    if (!existsSync(folder)) {
      this.set(c, { status: "error", error: `${folder} doesn't exist.${this.opts.folderHint ? ` ${this.opts.folderHint}` : ""}` });
      return;
    }
    this.set(c, { status: "starting", sessionId: resume, error: undefined, activity: undefined });
    c.stderr = [];
    const agent = this.opts.agents?.find(a => a.id === c.state.agent);
    if (c.state.agent && !agent) {
      this.set(c, { status: "error", error: "This chat’s agent is unavailable." });
      return;
    }
    let sdk: AgentSdk | undefined;
    try {
      if (!agent) sdk = (await this.opts.sdk()) as AgentSdk;
    } catch (e) {
      this.set(c, { status: "error", error: `Claude Code didn't load: ${(e as Error).message}` });
      return;
    }
    // Picked back up after a restart: the conversation as the transcript has it (read once, when it was first shown), plus anything sent meanwhile; after a terminal had it, read again.
    if (resume) {
      if (c.stale) {
        c.stale = false;
        c.loaded = false;
      }
      await this.loadHistory(c);
    }
    if (g !== c.gen) return;
    const inbox = new Inbox();
    const extra = agent ? {} : this.opts.queryOptions?.({ id: c.id, folder }) ?? {};
    const mcp = this.opts.mcpServers !== undefined ? val(this.opts.mcpServers) : undefined;
    const blocks = sdk ? await this.blockServer(c, sdk) : undefined;
    if (g !== c.gen) return;
    const servers = { ...((extra.mcpServers as Record<string, unknown> | undefined) ?? {}), ...(mcp ?? {}), ...(blocks ? { [BLOCK_SERVER]: blocks } : {}) };
    const append = this.systemAppend();
    let q: QueryLike;
    try {
      q = agent ? agentQuery(agent, {
        chatId: c.id, cwd: folder, resume, model: c.state.pickedModel || undefined, settings: { approvalPolicy: c.state.approvalPolicy, effort: c.state.effort },
        approve: async (title, details, signal) => {
          if (signal.aborted || c.gen !== g) return false;
          const answer = await this.canUseTool(c)(agent.name, details, {
            signal, title, toolUseID: this.nextId(), suppressAlwaysAllowRule: true,
          });
          return answer.behavior === "allow";
        },
        emit: event => {
          if (c.gen !== g || c.session?.q !== q) return;
          if (event.type === "activity") this.set(c, { activity: event.text });
          if (event.type === "delta") this.setStream(c, c.stream + event.text);
          if (event.type === "message") {
            this.setStream(c, "", true);
            this.push(c, { kind: "claude", id: event.id, text: event.text });
          }
        },
      }, inbox) : sdk!.query({
        prompt: inbox,
        options: {
          ...extra,
          cwd: folder,
          resume,
          model: c.state.pickedModel || undefined,
          permissionMode: c.state.mode,
          allowDangerouslySkipPermissions: this.allows("bypassPermissions"),
          includePartialMessages: true,
          canUseTool: this.canUseTool(c),
          hooks: this.hooks(c, extra),
          // With blocks, AskUserQuestion's questions are a block (canUseTool) and await_feedback needs no asking; without, its questions come as plain text.
          disallowedTools: [...new Set([...((extra.disallowedTools as string[] | undefined) ?? []), ...(blocks ? [] : [ASK_TOOL])])],
          ...(blocks ? { allowedTools: [...new Set([...((extra.allowedTools as string[] | undefined) ?? []), BLOCK_TOOL_NAME])] } : {}),
          ...(Object.keys(servers).length ? { mcpServers: servers } : {}),
          systemPrompt: append ? { type: "preset", preset: "claude_code", append } : { type: "preset", preset: "claude_code" },
          env: this.env(),
          stderr: (d: string) => (c.stderr = [...c.stderr, ...d.split(/\r?\n/).filter(Boolean)].slice(-20)),
        },
      });
    } catch (e) {
      this.set(c, { status: "error", error: `${agent?.name ?? "Claude Code"} didn't start: ${(e as Error).message}` });
      return;
    }
    c.session = { q, inbox };
    c.idleSince = Date.now();
    const sending = c.early;
    c.early = [];
    for (const text of sending) inbox.push(text);
    this.set(c, { status: sending.length ? "working" : "ready" });
    void q
      .initializationResult()
      .then((r) => {
        if (c.session?.q === q && !c.commands && r.commands) c.commands = r.commands;
        const next = r.models.map((m) => ({ value: m.value, name: m.displayName, ...(m.efforts && { efforts: m.efforts }) }));
        if (c.session?.q !== q) return;
        if (agent) return this.set(c, { agentModels: next });
        if (JSON.stringify(next) === JSON.stringify(this.models)) return;
        this.models = next;
        this.emitList();
      })
      .catch(() => undefined);
    void this.pump(c, q, resume ? sending : undefined);
  }

  /** Reads a session's messages until it ends. `resumed` holds what was sent to a picked-up session, to send again if picking it up failed. */
  private async pump(c: Chat, q: QueryLike, resumed?: Said[]) {
    let answered = false;
    let error: string | undefined;
    try {
      for await (const m of q) {
        if (c.session?.q !== q) return;
        if (m.type === "system" && m.subtype === "init") answered = true;
        this.take(c, m);
      }
    } catch (e) {
      error = (e as Error).message;
    }
    if (c.session?.q !== q) return; // closed on purpose: closed, idle, a terminal, quitting
    c.session = undefined;
    if (c.state.agent) {
      c.turnSince = undefined;
      c.stopping = false;
      this.save();
    }
    this.settleAsks(c, "The session ended.");
    this.settleBlocks(c, "The session ended.");
    this.setStream(c, "", true);
    if (resumed && !answered && !c.state.agent) {
      // The saved conversation couldn't be picked up (its transcript is gone): start a new one with what was sent.
      this.set(c, { sessionId: undefined });
      this.save();
      this.note(c, "Couldn't pick up the last conversation, so this is a new one.");
      c.early = resumed;
      return void this.open(c, true);
    }
    const why = error ?? (c.authFailed ? NOT_SIGNED_IN : undefined) ?? c.stderr.at(-1) ?? "Claude Code stopped.";
    // Stopped for want of a login: what was sent goes again once Claude Code is in (restartStopped).
    if (!c.state.agent && (c.authFailed || needsSignIn(why)) && c.lastSent) c.retry = { said: c.lastSent, at: Date.now() };
    c.authFailed = false;
    this.set(c, { status: "error", activity: undefined, jobs: undefined, error: why });
  }

  /**
   * A turn failed because Claude Code isn't signed in (or its login died): the
   * session goes (one started signed out stays so), and the chat stops with
   * Claude Code's words, so the screens offer the app's Sign in. The message
   * that failed goes again once it's in (restartStopped).
   */
  private signedOut(c: Chat, error: string) {
    c.authFailed = false;
    if (c.lastSent) c.retry = { said: c.lastSent, at: Date.now() };
    c.turnSince = undefined;
    c.turnResumed = false;
    c.idleSince = Date.now();
    this.closeSession(c);
    this.set(c, { status: "error", activity: undefined, error });
    this.save();
    this.notify(c, { kind: "needs", title: "Claude Code needs signing in", detail: error });
  }

  private settleAsks(c: Chat, message: string) {
    for (const p of c.asks.values()) p.resolve({ behavior: "deny", message });
    c.asks.clear();
  }

  /** Claude Code's whole set of live background tasks (it sends it whenever one starts or ends): the chat's jobs, the ones that just ended kept a moment. */
  private jobsNow(c: Chat, tasks: Array<Record<string, unknown>>) {
    const scheduled = (c.state.jobs ?? []).filter((j) => j.kind === SCHEDULED);
    const was = new Map((c.state.jobs ?? []).filter((j) => j.kind !== SCHEDULED).map((j) => [j.id, j]));
    const live = tasks
      .filter((t) => typeof t.task_id === "string" && !t.ambient)
      .map((t): ChatJob => {
        const id = t.task_id as string;
        const old = was.get(id);
        const agent = typeof t.subagent_type === "string" ? t.subagent_type : old?.agent;
        const paths = c.jobPaths.get(id) ?? old?.paths;
        return { id, kind: String(t.task_type ?? "task"), ...(agent ? { agent } : {}), title: String(t.description || old?.title || "A background job"), ...(old?.line ? { line: old.line } : {}), ...(paths?.length ? { paths } : {}), since: old?.since ?? Date.now() };
      });
    const ids = new Set(live.map((j) => j.id));
    // Gone from the set before its notification came (or without one): ended, which the notification then says how.
    const gone = [...was.values()].filter((j) => !ids.has(j.id)).map((j) => (j.ended ? j : (this.dropJobLater(c, j.id), { ...j, ended: "completed" as const })));
    if (!live.length && !gone.length && !was.size) return;
    this.set(c, { jobs: [...live, ...gone, ...scheduled] });
  }

  /** A job began (task_started): the folders its prompt names, and the tool call that started it. */
  private jobStarted(c: Chat, m: SdkMessage) {
    if (typeof m.task_id !== "string") return;
    if (typeof m.tool_use_id === "string") c.jobOf.set(m.tool_use_id, m.task_id);
    this.jobFound(c, m.task_id, pathsIn(`${m.prompt ?? ""}\n${m.description ?? ""}`));
  }

  /** A subagent's own message: the folders its tool calls work in go to the job that runs it. */
  private jobWorks(c: Chat, parent: string, content: unknown) {
    const id = c.jobOf.get(parent);
    if (!id || !Array.isArray(content)) return;
    const found: string[] = [];
    for (const b of content as Array<{ type?: string; input?: Record<string, unknown> }>) {
      if (b?.type !== "tool_use" || !b.input) continue;
      for (const k of ["file_path", "path", "notebook_path", "cwd"]) if (typeof b.input[k] === "string") found.push(...pathsIn(b.input[k] as string));
      if (typeof b.input.command === "string") found.push(...pathsIn(b.input.command));
    }
    this.jobFound(c, id, found);
  }

  /** Folders a job works in, added to what it had (first found first, at most a dozen). */
  private jobFound(c: Chat, id: string, found: string[]) {
    if (!found.length) return;
    const had = c.jobPaths.get(id) ?? [];
    const paths = [...new Set([...had, ...found])].slice(0, MAX_JOB_PATHS);
    if (paths.length === had.length) return;
    c.jobPaths.set(id, paths);
    const jobs = c.state.jobs ?? [];
    if (jobs.some((j) => j.id === id)) this.set(c, { jobs: jobs.map((j) => (j.id === id ? { ...j, paths } : j)) });
  }

  /**
   * The session's crons (CronCreate, ScheduleWakeup, /loop), as its Stop hook lists them at the end of each turn:
   * scheduled jobs that aren't running, each with the next time it fires. The session is kept while one waits.
   */
  private scheduledNow(c: Chat, crons: unknown) {
    if (!Array.isArray(crons)) return;
    const now = Date.now();
    const next: ChatJob[] = crons
      .filter((x): x is { id: string; schedule: string; recurring?: boolean; prompt?: string } => typeof x?.id === "string" && typeof x?.schedule === "string")
      .map((x) => {
        const at = nextCron(x.schedule, now - 60_000);
        const title = (x.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || (x.recurring ? "A recurring task" : "A wakeup");
        return { id: x.id, kind: SCHEDULED, title, since: now, schedule: x.schedule, ...(x.recurring ? { recurring: true } : {}), ...(at !== undefined ? { at } : {}) };
      });
    const was = (c.state.jobs ?? []).filter((j) => j.kind === SCHEDULED);
    const same = (a: ChatJob[]) => JSON.stringify(a.map((j) => [j.id, j.title, j.schedule, j.recurring, j.at]));
    if (same(was) === same(next)) return;
    this.set(c, { jobs: [...(c.state.jobs ?? []).filter((j) => j.kind !== SCHEDULED), ...next] });
  }

  /** The Stop hook that tells the host the session's crons, after any Stop hooks of the app's own. */
  private hooks(c: Chat, extra: Record<string, unknown>) {
    const theirs = (extra.hooks ?? {}) as Record<string, unknown[]>;
    const stop = async (input: { session_crons?: unknown }) => {
      this.scheduledNow(c, input?.session_crons ?? []);
      return {};
    };
    return { ...theirs, Stop: [...(theirs.Stop ?? []), { hooks: [stop] }] };
  }

  /** A job's progress: an agent's summary, or the tool it's on. */
  private jobProgress(c: Chat, m: SdkMessage) {
    const jobs = c.state.jobs ?? [];
    if (!jobs.some((j) => j.id === m.task_id && !j.ended)) return;
    const line: string | undefined = m.summary || (m.last_tool_name ? `Using ${toolLabel(String(m.last_tool_name))}` : undefined);
    const ran = typeof m.usage?.duration_ms === "number" ? Date.now() - m.usage.duration_ms : undefined;
    this.set(c, { jobs: jobs.map((j) => (j.id === m.task_id ? { ...j, ...(line ? { line } : {}), since: ran ? Math.min(j.since, ran) : j.since } : j)) });
  }

  /** A job ended (its task_notification): how, and its summary, for a moment before it goes. */
  private jobEnded(c: Chat, id: string, status: string, summary?: string) {
    const jobs = c.state.jobs ?? [];
    const job = jobs.find((j) => j.id === id);
    if (!job) return;
    const ended = status === "failed" || status === "stopped" ? status : "completed";
    if (!job.ended) this.dropJobLater(c, id);
    this.set(c, { jobs: jobs.map((j) => (j.id === id ? { ...j, ended, ...(summary ? { line: summary } : {}) } : j)) });
  }

  private dropJobLater(c: Chat, id: string) {
    const t = setTimeout(() => {
      const jobs = c.state.jobs ?? [];
      if (this.chats.has(c.id) && jobs.some((j) => j.id === id && j.ended)) this.set(c, { jobs: jobs.filter((j) => j.id !== id) });
    }, JOB_LINGER_MS);
    t.unref?.();
  }

  private closeSession(c: Chat) {
    const s = c.session;
    // Its jobs end with its process; whoever closed it says so with the change that follows.
    if (c.state.jobs) c.state = { ...c.state, jobs: undefined };
    c.session = undefined;
    c.gen++;
    c.starting = undefined;
    this.settleAsks(c, `${this.who()} closed the session.`);
    this.settleBlocks(c, `${this.who()} closed the session.`);
    c.stopping = false;
    c.commands = undefined;
    this.setStream(c, "", true);
    s?.inbox.close();
    s?.q.close();
  }

  /* --------------------------------------------------------------- actions */

  /**
   * Sends a message to a chat (the one shown unless named), as if typed there, with any images and files attached;
   * `from` says where it was sent from (a tag under it, a line Claude reads). `context` is the page's (a screen's
   * chips): out of sight ahead of the words, its labels tags under them. Only the app's main side passes `from`;
   * the transports pass a screen's `context`.
   */
  async send(text: string, ref?: string, images?: NewChatImage[], files?: NewChatFile[], from?: string, context?: SentContext[]): Promise<ChatState> {
    const c = this.find(ref);
    return this.deliver(c, text, await this.attach(c, images), this.attachFiles(c, files), from, this.screenContext(context));
  }

  /** The page's context as a screen sent it: labelled, with words, at most 20 parts of 20,000 characters each. */
  private screenContext(context?: SentContext[] | null): SentContext[] {
    return (context ?? [])
      .filter((x) => x && typeof x.text === "string" && x.text.trim())
      .slice(0, 20)
      .map((x) => ({ label: String(x.label ?? "").trim() || "On screen", text: x.text.trim().slice(0, 20_000) }));
  }

  /**
   * A message on its way: the app's augment first, then said. Synchronous when the augment is (and nothing's
   * waiting ahead of it), so newChat() comes back with the message in it; one sent while another waits on its
   * augment waits behind it.
   */
  private deliver(c: Chat, text: string, images: Attached[], files: ChatFile[], from?: string, screen: SentContext[] = []): ChatState | Promise<ChatState> {
    const go = (): ChatState | Promise<ChatState> => {
      const extra = this.augmented(c, text, images, files, screen);
      return isThenable(extra) ? extra.then((x) => this.say(c, text, images, files, from, screen, x)) : this.say(c, text, images, files, from, screen, extra);
    };
    const r = c.queue ? c.queue.then(go) : go();
    if (isThenable(r)) {
      const p: Promise<unknown> = r.catch(() => undefined).finally(() => {
        if (c.queue === p) c.queue = undefined;
      });
      c.queue = p;
    }
    return r;
  }

  /** Words alone, sent while a block waits, answer it (say()): nothing goes to Claude, so nothing's added. */
  private answersBlock = (c: Chat, text: string, images: Attached[], files: ChatFile[]) => c.blocks.size > 0 && Boolean(text.trim()) && !images.length && !files.length;

  /** The app's augment for a message, ready to go: at once when it's words, else once its images are read (or it's given up on). */
  private augmented(c: Chat, text: string, images: Attached[], files: ChatFile[], screen: SentContext[]): Extra | Promise<Extra> {
    const t = text.trim();
    const none: Extra = { images: [], files: [] };
    if (!this.opts.augment || !t || this.answersBlock(c, text, images, files) || /^\/(login|logout)$/i.test(t)) return none;
    const failed = (e: unknown): Extra => ({ ...none, note: `The app's context for this message was left out: ${e instanceof Error ? e.message : String(e)}` });
    let out: Augment | Promise<Augment>;
    try {
      out = this.opts.augment(t, this.stateOf(c), { context: screen });
    } catch (e) {
      return failed(e);
    }
    const ready = async (a: Augment): Promise<Extra> => {
      if (!a || typeof a === "string") return { ...none, text: a?.trim() || undefined };
      return { text: a.text?.trim() || undefined, label: a.label?.trim() || undefined, images: await this.attach(c, a.images), files: this.attachFiles(c, a.files) };
    };
    if (!isThenable(out) && (!out || typeof out === "string" || (!out.images?.length && !out.files?.length))) {
      try {
        // Words (and files by path) need no waiting.
        return !out || typeof out === "string" ? { ...none, text: out?.trim() || undefined } : { text: out.text?.trim() || undefined, label: out.label?.trim() || undefined, images: [], files: this.attachFiles(c, out.files) };
      } catch (e) {
        return failed(e);
      }
    }
    const ms = this.opts.augmentMs ?? 5_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<Extra>((resolve) => (timer = setTimeout(() => resolve({ ...none, note: `The app's context for this message took over ${Math.round(ms / 1000)} s, so it went without it.` }), ms)));
    return Promise.race([Promise.resolve(out).then(ready), late])
      .catch(failed)
      .finally(() => clearTimeout(timer));
  }

  /**
   * Everything a message carries out of sight, as one block in the context tag: the page context the chat was
   * started with (first message only), the app's augment, and the page's chips. The labels go under the message.
   */
  private contextFor(c: Chat, screen: SentContext[], extra: Extra): { text: string; labels: string[] } {
    const labels: string[] = [];
    const parts: string[] = [];
    if (c.context) parts.push(c.context);
    const own = extra.images.length || extra.files.length || extra.label;
    if (own) {
      const label = extra.label ?? "From the app";
      labels.push(label);
      const body = [extra.text ?? "", extra.files.length ? FileStore.trailer(extra.files).replace(/^Attached files/, "Files for this message") : ""].filter(Boolean).join("\n\n");
      parts.push(labelled("from-app", label, body || `${extra.images.length === 1 ? "An image" : `${extra.images.length} images`} of the app's.`));
    } else if (extra.text) parts.push(extra.text);
    if (screen.length) {
      parts.push("On screen as this was sent:");
      for (const s of screen) {
        labels.push(s.label);
        parts.push(labelled("on-screen", s.label, s.text));
      }
    }
    if (extra.images.length) parts.push(contextImagesLine(extra.images.length));
    return { text: parts.join("\n\n"), labels };
  }

  /** Files to send: checked (or kept, when uploaded), named on the message for the screens and listed for Claude. */
  private attachFiles(c: Chat, files?: NewChatFile[] | null): ChatFile[] {
    return (files ?? []).map((f) => this.files.incoming(f, c.state.folder));
  }

  /** Images to send, kept for the screens and as the content blocks Claude reads. */
  private async attach(c: Chat, images?: NewChatImage[] | null): Promise<Attached[]> {
    images ??= [];
    const out: Attached[] = [];
    for (const i of images) {
      const { bytes, type, name } = await this.images.incoming(i, c.state.folder);
      out.push({ image: this.images.keep(bytes, type, name), data: bytes.toString("base64"), type });
    }
    return out;
  }

  /**
   * The screens show what was said; Claude gets it after the page context the
   * chat was started with, if any is still waiting. Images go ahead of the
   * text, as the API suggests.
   */
  private say(c: Chat, text: string, images: Attached[] = [], files: ChatFile[] = [], from?: string, screen: SentContext[] = [], extra: Extra = { images: [], files: [] }): ChatState {
    const t = text.trim();
    if (!t && !images.length && !files.length) throw new Error("Say something to send.");
    if (!this.chats.has(c.id)) throw new Error("That chat was closed.");
    // /login and /logout are the app's sign-in (Claude Code's own need a terminal).
    const account = !images.length && !files.length ? /^\/(login|logout)$/i.exec(t)?.[1]?.toLowerCase() : undefined;
    if (account && c.state.agent) throw new Error("Use the agent’s own sign-in on this computer.");
    if (account === "login" && this.opts.signIn) return this.account(c, t, from, "login", this.opts.signIn);
    if (account === "logout" && this.opts.signOut) return this.account(c, t, from, "logout", this.opts.signOut);
    // A block waiting: words alone answer it (the turn is waiting on it, so a message would only queue behind it); with images or files, it ends and the message goes.
    const waiting = [...c.blocks.values()].at(-1);
    if (waiting && this.answersBlock(c, text, images, files)) {
      this.settleBlock(c, waiting.block.id, outcomeOf(answerFor(waiting.block, { text: t })));
      return this.stateOf(c);
    }
    this.settleBlocks(c, `${this.who()} sent a message instead.`);
    this.notify(c);
    // The files go to Claude as a list of paths after the words (it reads them with its tools); the screens show them as chips. Where it was sent from goes first, on a line of its own.
    from = from?.trim() || undefined;
    // A chat's page context (its first message only), the app's for these words (augment) and the page's (its chips) travel as one block, so the transcript's read back strips them all.
    const context = this.contextFor(c, screen, extra);
    const words = this.context.wrap(this.from.wrap([t, FileStore.trailer(files)].filter(Boolean).join("\n\n"), from), context.text);
    // The person's images, then the app's (which the context's last line names as such), then the words.
    const pictures = [...images, ...extra.images];
    const sent: Said = pictures.length
      ? [
          ...pictures.map((i) => ({ type: "image", source: { type: "base64", media_type: i.type as MediaType, data: i.data } })),
          ...(words ? [{ type: "text", text: words }] : []),
        ]
      : words;
    c.context = undefined;
    c.lastSent = sent;
    c.retry = undefined;
    const unnamed = !c.title;
    if (unnamed) this.titleFrom(c, t || (images.length === 1 ? "An image" : images.length ? `${images.length} images` : files.length === 1 ? files[0].name : `${files.length} files`));
    c.turnSince ??= Date.now();
    c.cutOff = undefined;
    this.save();
    this.push(c, { kind: "you", id: this.nextId(), text: t, images: images.length ? images.map((i) => i.image) : undefined, files: files.length ? files : undefined, ...(from ? { from } : {}), ...(context.labels.length ? { context: context.labels } : {}) });
    if (extra.note) this.note(c, extra.note, true);
    this.set(c, { status: "working", error: undefined });
    if (unnamed) this.nameFrom(c, t);
    if (c.session) c.session.inbox.push(sent);
    else {
      c.early.push(sent);
      void this.startChat(c);
    }
    return this.stateOf(c);
  }

  /**
   * /login or /logout in a chat: the app's sign-in or sign-out runs, the chat
   * saying so as it goes. Nothing goes to Claude. Once signed in, the app calls
   * restartStopped(), which sends a message that had failed for want of it again.
   */
  private account(c: Chat, text: string, from: string | undefined, what: "login" | "logout", run: () => Promise<string | void>): ChatState {
    this.push(c, { kind: "you", id: this.nextId(), text, ...(from ? { from } : {}) });
    if (what === "login") this.note(c, "Signing Claude Code in: finish in the browser window that opens.");
    run().then(
      (line) => this.chats.has(c.id) && this.note(c, line || (what === "login" ? "Claude Code is signed in." : "Claude Code is signed out.")),
      (e: unknown) => this.chats.has(c.id) && this.note(c, `${what === "login" ? "Signing in" : "Signing out"} didn't finish: ${e instanceof Error ? e.message : String(e)}`, true),
    );
    return this.stateOf(c);
  }

  /** Stop: ends the turn a chat is on. */
  async stop(ref?: string): Promise<ChatState> {
    const c = this.find(ref);
    if (!c.session || c.state.status !== "working") return this.stateOf(c);
    c.stopping = true;
    this.settleAsks(c, `${this.who()} stopped this turn.`);
    this.settleBlocks(c, `${this.who()} stopped this turn.`);
    await c.session.q.interrupt().catch(() => undefined);
    return this.stateOf(c);
  }

  /**
   * New chat: a fresh chat beside the others, in the default folder, which is
   * then shown. With `model` it runs on that, `text` is its first message and
   * `title` names its chip. `context` goes to Claude ahead of the first message
   * without being shown, and `about` names what it's about (an app's "Ask
   * Claude about this"). `folder` puts it somewhere other than the default.
   */
  newChat(o: NewChatOptions = {}): ChatState {
    const was = this.shown();
    // New in a chat nothing's been said in yet stays in it (unless something holds it open elsewhere).
    const spare = this.spares();
    if (!Object.values(o).some((v) => v !== undefined && v !== "") && spare.includes(was)) return this.stateOf(was);
    for (const c of spare) this.drop(c);
    const c = this.addChat(o);
    c.context = o.context?.trim() || undefined;
    this.listChanged();
    // Its session starts with its first message. An augment that has to be waited on adds it a moment later.
    if (o.text?.trim()) {
      const r = this.deliver(c, o.text, [], [], o.from);
      if (!isThenable(r)) return r;
      r.catch((e: unknown) => this.chats.has(c.id) && this.note(c, `That message didn't go: ${e instanceof Error ? e.message : String(e)}`, true));
    }
    return this.stateOf(c);
  }

  /** A chat's chip: that chat is shown, its conversation read in. A chat nothing was said in goes when it's left. */
  select(ref: string): ChatsState {
    const c = this.find(ref);
    if (c.id !== this.current) {
      for (const x of this.spares()) if (x !== c) this.drop(x);
      this.current = c.id;
      this.listChanged();
    }
    void this.loadHistory(c);
    return this.state();
  }

  /** A chip's ×: ends the chat's session and takes it off. Its transcript stays in Claude Code (claude --resume). */
  close(ref?: string): ChatsState {
    const c = this.find(ref);
    const order = [...this.chats.keys()];
    const i = order.indexOf(c.id);
    const wasShown = c.id === this.shown().id;
    this.drop(c);
    if (wasShown) {
      this.current = order[i + 1] ?? order[i - 1] ?? "";
      void this.loadHistory(this.shown());
    }
    this.listChanged();
    return this.state();
  }

  /** What a kept conversation is called: its /rename title, Claude Code's summary or its first message, without a page's context or where it was sent from. */
  private pastTitle = (s: { customTitle?: string; summary?: string; firstPrompt?: string }) => this.from.read(this.context.strip(s.customTitle || s.summary || s.firstPrompt || "")).text;

  /**
   * Past chats: the conversations Claude Code kept on this machine, newest
   * first, the host's own and terminal sessions alike, in the default folder
   * (or every folder, with pastChats "all"; or `folder`'s). Every word of
   * `query` has to be in its title, first message or folder.
   */
  async past(o: { query?: string; folder?: string; limit?: number; offset?: number } = {}): Promise<{ total: number; chats: PastChat[] }> {
    if (this.opts.pastChats === "none") return { total: 0, chats: [] };
    const sdk = (await this.opts.sdk()) as AgentSdk;
    const words = (o.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const open = new Map<string, string>();
    for (const c of this.chats.values()) if (!c.state.agent && c.state.sessionId) open.set(c.state.sessionId, c.id);
    const dir = o.folder ?? (this.opts.pastChats === "all" ? undefined : this.defaults().folder);
    const found = (await sdk.listSessions(dir ? { dir } : undefined)).filter(
      (s) => s.cwd && words.every((w) => `${s.customTitle ?? ""} ${s.summary ?? ""} ${s.firstPrompt ?? ""} ${s.cwd}`.toLowerCase().includes(w)),
    );
    const from = Math.max(0, o.offset ?? 0);
    const chats: PastChat[] = found.map((s) => ({
        sessionId: s.sessionId,
        title: firstLine(this.pastTitle(s), 200) || "Untitled",
        folder: s.cwd!,
        updated: new Date(s.lastModified).toISOString(),
        branch: s.gitBranch,
        chat: open.get(s.sessionId),
      }));
    for (const [sessionId, row] of this.history) {
      const agent = this.opts.agents?.find(a => a.id === row.agent);
      if (!agent || (dir && row.folder !== dir)) continue;
      if (!words.every(w => [row.title, row.folder, agent.name].join(" ").toLowerCase().includes(w))) continue;
      const chat = [...this.chats.values()].find(c => c.state.agent === row.agent && c.state.sessionId === row.id);
      chats.push({ sessionId, agentName: agent.name, title: row.title, folder: row.folder, updated: row.updated, chat: chat?.id });
    }
    if (this.history.size) chats.sort((a, b) => b.updated.localeCompare(a.updated));
    return { total: chats.length, chats: chats.slice(from, from + (o.limit ?? 50)) };
  }

  /**
   * A Past chats row: picks a kept conversation back up as a chat beside the
   * others, in the folder it worked in, which is then shown with the
   * conversation so far. One already open is just shown.
   */
  async load(sessionId: string): Promise<ChatsState> {
    if (this.opts.pastChats === "none") throw new Error("Past chats aren't open here.");
    const record = this.history.get(sessionId);
    if (record && !this.opts.agents?.some(a => a.id === record.agent)) throw new Error("This chat’s agent is unavailable.");
    const opened = () => [...this.chats.values()].find(c => c.state.agent === record?.agent && c.state.sessionId === (record?.id ?? sessionId));
    if (opened()) return this.select(opened()!.id);
    const info = record ? { sessionId: record.id, cwd: record.folder, customTitle: record.title }
      : await ((await this.opts.sdk()) as AgentSdk).getSessionInfo(sessionId);
    if (!info?.cwd) throw new Error(`No conversation ${sessionId}.`);
    if (!existsSync(info.cwd)) throw new Error(`${info.cwd} isn't there any more, so that conversation can't pick back up.`);
    // Opened meanwhile, by a second click.
    if (opened()) return this.select(opened()!.id);
    for (const x of this.spares()) this.drop(x);
    const d = this.defaults();
    const c = this.makeChat({ id: this.nextId(), agent: record?.agent, approvalPolicy: record?.approvalPolicy, effort: record?.effort, sessionId: info.sessionId, folder: info.cwd, model: record?.model ?? d.model, mode: record ? "default" : d.mode });
    this.titleFrom(c, this.pastTitle(info));
    this.chats.set(c.id, c);
    this.current = c.id;
    this.listChanged();
    void this.loadHistory(c);
    return this.state();
  }

  /** Allow, Always allow (Claude Code's suggested rule, or else the whole tool, for the rest of the session) or Deny, in whichever chat asked. */
  answer(id: string, decision: AskDecision): ChatState {
    const c = [...this.chats.values()].find((x) => x.asks.has(id));
    const p = c?.asks.get(id);
    if (!c || !p) throw new Error(`No permission prompt ${id} is waiting.`);
    c.asks.delete(id);
    p.resolve(
      decision === "deny"
        ? { behavior: "deny", message: `${this.who()} said no.` }
        : { behavior: "allow", updatedInput: p.input, updatedPermissions: decision === "always" ? p.suggestions : undefined },
    );
    if (!c.asks.size) this.notify(c);
    this.changed(c);
    return this.stateOf(c);
  }

  /**
   * Answers a waiting block, in whichever chat it's in: with its value (checked
   * against it: a pick in range, an offered choice, a form's required fields),
   * or words. Its call returns, and Claude goes on with the answer.
   */
  reply(id: string, answer: RawAnswer): ChatState {
    const c = [...this.chats.values()].find((x) => x.blocks.has(id));
    const p = c?.blocks.get(id);
    if (!c || !p) throw new Error(`No block ${id} is waiting.`);
    this.settleBlock(c, id, outcomeOf(answerFor(p.block, answer ?? {})));
    return this.stateOf(c);
  }

  /**
   * An app block's page: the ui:// resource its app's MCP server serves (MCP
   * Apps), read through the chat's session, with its policy put first in its
   * head (the spec's defaults and the domains it declared). Only a page a block
   * in this chat asked for, and only while the session is up.
   */
  async appPage(ref: string, app: string, uri: string): Promise<AppPage> {
    const c = this.find(ref);
    if (!uri.startsWith("ui://")) throw new Error(`${uri} isn't an app page's address (ui://…).`);
    const asks = (b?: ChatBlock) => b?.kind === uri && b.app === app;
    if (![...c.blocks.values()].some((p) => asks(p.block)) && !c.state.items.some((i) => i.kind === "tool" && asks(i.block))) throw new Error(`Claude didn't ask for ${uri} in this chat.`);
    const q = c.session?.q;
    if (!q) throw new Error("This chat's session isn't running, so the app's page can't be read.");
    if (!q.readMcpResource) throw new Error("This Claude Code can't read app pages; update @anthropic-ai/claude-agent-sdk.");
    const r = await q.readMcpResource(app, uri);
    const item = r.contents.find((x) => x.uri === uri) ?? r.contents[0];
    const html = item?.text ?? (item?.blob ? Buffer.from(item.blob, "base64").toString("utf8") : undefined);
    if (!html) throw new Error(`${app} sent no page for ${uri}.`);
    const ui = (item._meta?.ui ?? {}) as { csp?: PageCsp; prefersBorder?: boolean };
    return { html: withPolicy(html, ui.csp), prefersBorder: ui.prefersBorder };
  }

  /**
   * A file an app block's page asked for (the bridge's file()): a path the
   * block's props name, or a file in that path's folder or below it (a .gltf's
   * .bin, an .obj's .mtl and textures, the parts a set's sidecar lists). Only
   * for an app block in this chat, waiting or on its row; anything else is
   * refused. Up to 512 MB.
   */
  async blockFile(ref: string, blockId: string, file: string): Promise<FileBytesOut> {
    const c = this.find(ref);
    const block = c.blocks.get(blockId)?.block ?? c.state.items.flatMap((i) => (i.kind === "tool" && i.block?.id === blockId ? [i.block] : []))[0];
    if (!block) throw new Error(`No block ${blockId} in this chat.`);
    if (!block.kind.startsWith("ui://")) throw new Error("Only an app's page reads files.");
    const path = readablePath(file, block.props);
    const st = await stat(path).catch(() => undefined);
    if (!st?.isFile()) throw new Error(`${basename(path)} isn't there.`);
    if (st.size > MAX_FILE_BYTES) throw new Error(`${basename(path)} is ${Math.round(st.size / 1024 / 1024)} MB, over the 512 MB a page reads.`);
    const bytes = await readFile(path);
    return { bytes, type: fileType(path), name: basename(path), size: bytes.length };
  }

  /** Continue in terminal: a chat's conversation in Claude Code in a terminal. The host lets go of it, and picks it back up from the transcript at its next message. */
  terminal(ref?: string): { folder: string; command: string } {
    if (this.opts.terminal === false) throw new Error("Continue in terminal isn't open here.");
    const c = this.find(ref);
    if (c.state.agent) throw new Error("Terminal handoff is only available for Claude Code.");
    const { folder, sessionId, pickedModel } = c.state;
    const command = `${sessionId ? `claude --resume ${sessionId}` : "claude"}${pickedModel ? ` --model ${pickedModel}` : ""}`;
    if (c.session) {
      this.closeSession(c);
      this.set(c, { status: "off", activity: undefined });
      this.note(c, "Continued in a terminal. Send a message here to pick it back up.");
    }
    // A turn it was on is the terminal's now, not one for a restart to pick up.
    c.turnSince = c.cutOff = undefined;
    c.turnResumed = false;
    this.save();
    // What the terminal adds comes in when it's picked back up.
    if (sessionId) c.stale = true;
    (this.opts.openTerminal ?? openTerminal)(folder, command);
    return { folder, command };
  }

  private setMode(c: Chat, mode: ClaudeMode) {
    this.set(c, { mode });
    this.save();
    void c.session?.q.setPermissionMode(mode).catch((e: Error) => this.note(c, `Couldn't change the mode: ${e.message}`, true));
  }

  /** An alias or id, or "" for Claude Code's default. */
  private setModel(c: Chat, model: string) {
    this.set(c, { pickedModel: model, model: model || undefined });
    this.save();
    void c.session?.q.setModel(model || undefined).catch((e: Error) => this.note(c, `Couldn't change the model: ${e.message}`, true));
  }

  /** A chat's mode, model or name. New chats take the last mode and model picked, unless the app sets their defaults itself; a blank name names it for its first message again. */
  configure(ref: string | undefined, o: ChatSettings): ChatState {
    if (o.mode && !this.allows(o.mode)) throw new Error(`Chats here can't be put in ${o.mode} mode.`);
    const c = this.find(ref);
    if (o.agent !== undefined || o.model !== undefined) c.preferenceResolved = true;
    if (o.agent !== undefined && o.agent !== (c.state.agent ?? "claude")) {
      if (!this.opts.agents?.some(a => a.id === o.agent) && o.agent !== "claude") throw new Error("Unknown chat agent.");
      if ((c.state.sessionId && this.history.has(c.state.agent + ":" + c.state.sessionId)) || c.state.items.length || c.early.length || c.queue || c.state.status === "working" || !c.loaded)
        throw new Error("Start a new chat to change agents.");
      if (o.mode || o.model !== undefined) throw new Error("Choose the agent before configuring it.");
      this.closeSession(c);
      const agent = o.agent === "claude" ? undefined : o.agent;
      const defaults = this.defaults();
      const pickedModel = agent ? "" : defaults.model;
      this.set(c, { agent, agentModels: undefined, status: "off", sessionId: undefined, error: undefined,
        pickedModel, model: pickedModel || undefined, mode: agent ? "default" : defaults.mode });
    }
    if (o.approvalPolicy !== undefined || o.effort !== undefined) {
      if (c.state.agent !== "codex") throw new Error("These settings are for Codex chats.");
      if (o.approvalPolicy !== undefined && !["on-request", "untrusted", "never", "auto-review"].includes(o.approvalPolicy)) throw new Error("Unknown approval policy.");
      if (o.effort !== undefined && !["", "minimal", "low", "medium", "high", "xhigh", "max"].includes(o.effort)) throw new Error("Unknown reasoning effort.");
      const patch = { ...(o.approvalPolicy !== undefined && { approvalPolicy: o.approvalPolicy }), ...(o.effort !== undefined && { effort: o.effort }) };
      this.set(c, patch);
      c.session?.q.setAgentSettings?.(patch);
    }
    if (c.state.agent && o.mode) throw new Error("This agent controls its own permissions.");
    if (c.state.agent && o.model && !c.state.agentModels?.some(m => m.value === o.model)) throw new Error("Unknown agent model.");
    if (o.mode) {
      this.setMode(c, o.mode);
      this.picked = { ...this.picked, mode: o.mode };
    }
    if (o.model !== undefined) {
      this.setModel(c, o.model);
      if (!c.state.agent) this.picked = { ...this.picked, model: o.model };
    }
    if (o.title !== undefined) {
      c.title = firstLine(o.title, 60) || undefined;
      if (!c.title) {
        const first = c.state.items.find((i) => i.kind === "you")?.text;
        this.titleFrom(c, first);
        this.nameFrom(c, first);
      }
      this.changed(c);
    }
    this.save();
    return this.stateOf(c);
  }

  /** The slash commands a chat's session takes, for the box's / menu. Its session starts if it isn't up (typing starts it anyway). */
  async commands(ref?: string): Promise<ChatCommand[]> {
    const c = this.find(ref);
    if (c.state.agent) return [];
    // A chat stopped for want of a login stays stopped (and showing Sign in) while /login is typed.
    const signedOut = c.state.status === "error" && needsSignIn(c.state.error);
    if (!signedOut) await this.startChat(c);
    const q = c.session?.q;
    if (q && !c.commands && q.supportedCommands) {
      const list = await q.supportedCommands().catch(() => undefined);
      if (c.session?.q === q && !c.commands) c.commands = list;
    }
    // The app's sign-in stands in for Claude Code's terminal-only /login and /logout.
    const own: ChatCommand[] = [
      ...(this.opts.signIn ? [{ name: "login", description: "Sign Claude Code in with your Claude account", builtin: true }] : []),
      ...(this.opts.signOut ? [{ name: "logout", description: "Sign Claude Code out on this computer", builtin: true }] : []),
    ];
    return [...own, ...menuCommands(c.commands ?? [], this.terminalOnly).filter((x) => !own.some((o) => o.name === x.name))];
  }

  /** The app's defaults changed (its settings): mode and model apply to the chat shown too; a new folder is for new chats, or the shown one if nothing's been said in it. */
  defaultsChanged(patch: { mode?: ClaudeMode; model?: string; folder?: string }) {
    const c = this.shown();
    if (!c.state.agent && patch.mode && this.allows(patch.mode)) this.setMode(c, patch.mode);
    if (!c.state.agent && patch.model !== undefined) this.setModel(c, patch.model);
    if (patch.folder && patch.folder !== c.state.folder) {
      if (!this.blank(c)) this.note(c, `New chats work in ${patch.folder}.`);
      else {
        // Its session starts there with its first message.
        this.closeSession(c);
        this.set(c, { folder: patch.folder, status: "off", sessionId: undefined });
        this.save();
      }
    }
  }

  /** An image to draw: a kept id, or a path, file:, data: or http(s) address from a reply. */
  async image(ref: string, folder?: string, thumb?: ThumbSize): Promise<ImageBytesOut> {
    return this.images.read(ref, folder, thumb);
  }

  /** A recording's words, from the host's voice (a screen's mic: dictation, voice mode). "" when nothing was said. */
  async transcribe(audio: { data: unknown; type?: string }, ref?: string): Promise<string> {
    const voice = this.opts.voice;
    if (!voice?.transcribe) throw new Error("There's no speech to text here.");
    const data = audioBytes(audio?.data);
    if (!data.length) throw new Error("That recording was empty.");
    if (data.length > MAX_AUDIO_BYTES) throw new Error("That recording is too long to transcribe.");
    const c = ref ? this.find(ref) : undefined;
    const words = await voice.transcribe({ data, type: audio.type || "audio/wav" }, { chat: c && this.stateOf(c) });
    return (words ?? "").trim();
  }

  /** A screen's mic is opening: the voice gets ready (whisperCpp's server loads its model) while the person talks. */
  async warmVoice(): Promise<void> {
    await this.opts.voice?.warm?.().catch(() => undefined);
  }

  /** A reply read aloud by the host's voice, as audio to play. The screens use the browser's voices when the host has none. */
  async speak(text: string, ref?: string): Promise<AudioBytesOut> {
    const voice = this.opts.voice;
    if (!voice?.speak) throw new Error("There's no voice here to read it aloud.");
    if (!text?.trim()) throw new Error("Nothing to read aloud.");
    const c = ref ? this.find(ref) : undefined;
    const out = await voice.speak(text.trim().slice(0, 20_000), { chat: c && this.stateOf(c) });
    // A Buffer, so a JSON transport carries it as image bytes go ({type: "Buffer", data}).
    return { bytes: Buffer.from(out.data), type: out.type || "audio/wav" };
  }

  /** The app is quitting: every chat's session ends, and the voice lets go (a whisper server stops). They pick back up at the next start. */
  end() {
    this.chats.forEach((c) => this.closeSession(c));
    try {
      this.opts.voice?.dispose?.();
    } catch {
      // Quitting anyway.
    }
  }

  /** Stops the host's timers and every session: for a host that's being replaced. */
  dispose() {
    this.end();
    this.timers.forEach((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
    this.listeners.clear();
  }

  /**
   * Claude Code signed in: a session that's up but not on a turn goes (one
   * started before the sign-in would carry on without it), every chat that
   * had stopped is ready again, and one whose message failed for want of the
   * login in the last half hour sends it again. The rest pick their
   * conversation back up at their next message.
   */
  restartStopped() {
    const now = Date.now();
    for (const c of this.chats.values()) {
      if (c.state.agent) continue;
      const again = c.retry && now - c.retry.at < RETRY_MS ? c.retry.said : undefined;
      c.retry = undefined;
      if (c.state.status === "working" || c.state.status === "starting" || c.asks.size || c.blocks.size || c.state.jobs?.some((j) => !j.ended)) continue;
      if (c.session) {
        this.closeSession(c);
        this.set(c, { status: "off" });
      }
      if (again) {
        this.note(c, "Claude Code is signed in: sending your last message again.");
        c.turnSince = now;
        this.save();
        c.early.push(again);
        this.set(c, { status: "working", error: undefined });
        void this.startChat(c);
      } else if (c.state.status === "error") this.set(c, { status: "off", error: undefined });
    }
  }

  /** A note on a chat's conversation from the app (something it did for Claude, like a hook's): shown, not sent to Claude, and not kept in the transcript. */
  addNote(ref: string, text: string): void {
    this.note(this.find(ref), text);
  }

  /**
   * The chats whose turn the app's last run cut short (it quit, crashed or
   * updated mid-turn), each picked back up: its session resumes and Claude is
   * told the turn was cut off, to check what got done before carrying on. A
   * turn cut off more than `withinMs` ago (two hours) or one already picked up
   * once (so a turn that restarts the app doesn't go round) gets a note saying
   * so instead. Call it once the app is ready for sessions (its MCP servers
   * up). Returns the ids of the chats picked up.
   */
  resumeInterrupted(o: { withinMs?: number; message?: (since: Date) => string } = {}): string[] {
    const within = o.withinMs ?? 2 * 60 * 60_000;
    const picked: string[] = [];
    for (const c of this.chats.values()) {
      const at = c.cutOff;
      if (!at) continue;
      c.cutOff = undefined;
      if (!c.state.sessionId) continue;
      const again = c.turnResumed;
      c.turnResumed = false;
      if (again || Date.now() - at > within) void this.loadHistory(c).then(() => this.note(c, `A restart cut off the turn begun at ${clock(at)}. Say carry on to pick it back up.`));
      else {
        picked.push(c.id);
        void this.resumeTurn(c, at, o.message);
      }
    }
    this.save();
    return picked;
  }

  private async resumeTurn(c: Chat, at: number, message?: (since: Date) => string) {
    // The conversation read in first, so the note comes after it.
    await this.loadHistory(c);
    if (!this.chats.has(c.id) || c.session || c.state.status === "working") return;
    const text =
      message?.(new Date(at)) ??
      `The app closed (quit, crashed or updated) while you were on the turn begun at ${clock(at)}, and cut it off. Check what actually got done (files written, commands run, anything half-applied) before redoing any of it, then carry on where you left off. If finishing it no longer makes sense, say so in a line instead.`;
    this.note(c, `Picked back up after a restart cut off the turn begun at ${clock(at)}.`);
    // In the context tag, so read back from the transcript it's no message of the person's.
    c.early.push(this.context.wrap("", text));
    c.turnSince = at;
    c.turnResumed = true;
    this.save();
    this.set(c, { status: "working", error: undefined });
    void this.startChat(c);
  }

  /** Claude Code signed out: every session goes, so a chat's next turn starts a fresh one with whatever sign-in there is then. */
  dropSessions() {
    for (const c of this.chats.values())
      if (!c.state.agent && c.session) {
        this.closeSession(c);
        this.set(c, { status: "off" });
      }
  }

  private notify(c: Chat, n?: ChatNotice) {
    this.opts.notify?.(n, this.stateOf(c), this.chats.size);
  }
}
