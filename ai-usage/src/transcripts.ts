// Claude Code transcripts (~/.claude/projects/<folder>/<session>.jsonl, and <session>/subagents/*.jsonl) read a line
// at a time into a session: where it ran, its title, its tokens by day and model, and what its tool calls touched.
// Pure: the caller reads the files and hands each line in, with one `seen` set of message ids across every file, so a
// message written twice (a resumed session, a subagent's copy) counts once.

import type { Days } from "./items.js";
import { dayOf } from "./periods.js";
import { addTok, tokOfUsage, zeroTok, type Usage } from "./prices.js";

/** One session as scanned on a computer: its tokens by day and model, and what it worked on. */
export interface ScannedSession {
  id: string;
  cwd?: string;
  /** Claude Code's entrypoint: cli, sdk-ts (the Agent SDK), claude-desktop… */
  entry?: string;
  title?: string;
  start?: string;
  end?: string;
  msgs: number;
  days: Days;
  /** Folders its tool calls touched (folder keys) and apps it loaded (tool:<id>), counted. */
  hints: Record<string, number>;
}

/** A session while its lines are read: the titles it might take, until finishSession picks one. */
export interface SessionAcc extends ScannedSession {
  customTitle?: string;
  aiTitle?: string;
  prompt?: string;
}

export const newSession = (id: string): SessionAcc => ({ id, msgs: 0, days: {}, hints: {} });

/** The title a session shows: the one its person gave it, else Claude Code's, else its first message. */
export function finishSession(acc: SessionAcc): SessionAcc {
  acc.title = acc.customTitle ?? acc.aiTitle ?? acc.prompt;
  return acc;
}

export interface LineOptions {
  /** Lines past this many characters are a tool's output or an API request's body, never a message's usage. */
  longLine?: number;
  /**
   * Turns a tool call into hints (folder keys it touched, tool:<id> for an app's context it loaded). Default: paths
   * under a "source" folder, and benhaus load_context calls. Pass false for none.
   */
  hints?: false | ((acc: SessionAcc, block: { name?: string; input?: Record<string, unknown> }) => void);
}

const SOURCE_PATH = /[a-z]:[\\/]+source[\\/]+([a-z0-9._-]+(?:[\\/]+[a-z0-9._-]+)?)/gi;

/** The default hints: folders under source in a tool call's input, and an app it loaded the context of. */
export function sourceHints(acc: SessionAcc, block: { name?: string; input?: Record<string, unknown> }) {
  const input = block.input;
  if (!input) return;
  if (/load_context$/.test(block.name ?? "") && typeof input.id === "string") {
    const k = `tool:${input.id.toLowerCase()}`;
    acc.hints[k] = (acc.hints[k] ?? 0) + 3;
    return;
  }
  const text = JSON.stringify(input).slice(0, 4000).replace(/\\\\/g, "/");
  for (const m of text.matchAll(SOURCE_PATH)) {
    const k = m[1].replace(/\\/g, "/").toLowerCase();
    acc.hints[k] = (acc.hints[k] ?? 0) + 1;
  }
}

/** A user message's first words, as a title: none for a tag, a command or an interruption. */
export function promptOf(content: unknown): string | undefined {
  const text = typeof content === "string" ? content : Array.isArray(content) ? (content.find((c) => c?.type === "text")?.text as string | undefined) : undefined;
  const t = text?.trim();
  if (!t || t.startsWith("<") || t.startsWith("[Request interrupted")) return undefined;
  return t.replace(/\s+/g, " ").slice(0, 120);
}

/** A transcript line, as much of it as matters here. */
export interface Line {
  type?: string;
  cwd?: string;
  entrypoint?: string;
  timestamp?: string;
  isMeta?: boolean;
  isSidechain?: boolean;
  aiTitle?: string;
  customTitle?: string;
  message?: { id?: string; model?: string; content?: unknown; usage?: Usage };
}

/** One line into its session. `seen` holds message ids already counted, across every transcript. */
export function takeLine(acc: SessionAcc, raw: string, seen: { has(id: string): boolean; add(id: string): unknown }, o: LineOptions = {}) {
  // Cheap checks first: most lines are tool output, request bodies and snapshots nobody needs here.
  if (raw.length > (o.longLine ?? 2_000_000)) return;
  const assistant = raw.includes('"type":"assistant"');
  const title = !assistant && (raw.startsWith('{"type":"ai-title"') || raw.startsWith('{"type":"custom-title"'));
  const user = !assistant && !acc.prompt && raw.includes('"type":"user"');
  const where = !acc.cwd && raw.includes('"cwd"');
  if (!assistant && !title && !user && !where) return;
  let l: Line;
  try {
    l = JSON.parse(raw);
  } catch {
    return;
  }
  if (l.cwd && !acc.cwd) acc.cwd = l.cwd;
  if (l.entrypoint && !acc.entry) acc.entry = l.entrypoint;
  if (l.type === "ai-title" && l.aiTitle) acc.aiTitle = l.aiTitle;
  if (l.type === "custom-title" && l.customTitle) acc.customTitle = l.customTitle;
  if (l.type === "user" && !l.isMeta && !acc.prompt) acc.prompt = promptOf(l.message?.content);
  if (l.type !== "assistant" || !l.message) return;
  const m = l.message;
  const hints = o.hints === undefined ? sourceHints : o.hints;
  if (hints && Array.isArray(m.content)) for (const b of m.content) if (b?.type === "tool_use") hints(acc, b);
  const u = m.usage;
  if (!u || !m.id || seen.has(m.id)) return;
  seen.add(m.id);
  const ts = l.timestamp;
  if (ts) {
    if (!acc.start || ts < acc.start) acc.start = ts;
    if (!acc.end || ts > acc.end) acc.end = ts;
  }
  const day = dayOf(ts ? new Date(ts) : new Date());
  const byModel = (acc.days[day] ??= {});
  addTok((byModel[m.model ?? "unknown"] ??= zeroTok()), tokOfUsage(u));
  acc.msgs++;
}
