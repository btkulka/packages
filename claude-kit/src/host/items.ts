import { settled } from "@btkulka/chat-blocks";
import type { ChatImage, ChatItem } from "../types.js";
import { blockOf, outcomeFrom } from "./blocks.js";
import type { TranscriptEntry } from "./transcript.js";

// Claude Code's messages as a chat's rows: what's said, each tool call with
// its result, notes. Used for live turns and for a transcript read back.

export const MAX_ITEMS = 300;

export type Block = {
  type: string;
  id?: string;
  name?: string;
  input?: unknown;
  text?: string;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  source?: { type?: string; media_type?: string; data?: string };
};
export const blocks = (content: unknown): Block[] => (Array.isArray(content) ? (content as Block[]) : typeof content === "string" ? [{ type: "text", text: content }] : []);

/** Keeps an image block's bytes and names it for a row (host/images.ts's keepBlock). */
export type KeepBlock = (source: Block["source"]) => ChatImage | undefined;

/** The line a tool row shows: its command, file, pattern or address. */
export function detailOf(input: unknown, max = 300): string | undefined {
  const i = (input ?? {}) as Record<string, unknown>;
  const v = ["command", "file_path", "notebook_path", "path", "pattern", "url", "query", "description", "prompt", "plan"].map((k) => i[k]).find((x) => typeof x === "string" && x.trim());
  if (typeof v === "string") return v.length > max ? `${v.slice(0, max)}…` : v;
  const json = Object.keys(i).length ? JSON.stringify(i) : undefined;
  return json && json.length > max ? `${json.slice(0, max)}…` : json;
}

/** A text's first line that says something, on one line, cut at `max`. */
export function firstLine(text: string, max: number) {
  const line = text.split("\n").find((l) => l.trim())?.trim().replace(/\s+/g, " ") ?? "";
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

/** A result's text; its images show as images. */
const textOf = (content: unknown) =>
  blocks(content)
    .map((b) => (b.type === "text" ? b.text : ""))
    .join("\n")
    .trim();

/** What the CLI puts in the transcript as the user that the person didn't type: command output, interrupts, reminders, messages from other sessions. */
const typed = (text?: string) => Boolean(text?.trim()) && !/^\s*(<[\w-]+(\s[^>]*)?>|\[Request interrupted|Caveat: )/.test(text!);

const isToolUse = (b: Block) => (b.type === "tool_use" || b.type === "server_tool_use" || b.type === "mcp_tool_use") && Boolean(b.id && b.name);

/** A label as it goes in an attribute: one line, no quotes or brackets. */
const attr = (s: string) => s.replace(/[\s]+/g, " ").replace(/["<>]/g, "'").trim().slice(0, 120);

/** A labelled part of a message's context (the page's, the app's): `<tag label="…">text</tag>`, its label read back under the message. */
export const labelled = (tag: "on-screen" | "from-app", label: string, text: string) => `<${tag} label="${attr(label)}">\n${text.trim()}\n</${tag}>`;

/** The line that says the last images on a message are the app's context, not the person's: read back, they aren't shown as theirs. */
export const contextImagesLine = (n: number) => `The last ${n === 1 ? "image" : `${n} images`} with this message ${n === 1 ? "is" : "are"} the app's context, not the person's.`;
const CONTEXT_IMAGES = /The last (?:image|(\d+) images) with this message (?:is|are) the app's context/;

/**
 * The context a message carries out of sight, wrapped in `tag` ahead of its words (a page's, the app's augment's);
 * how to take it back off; and, read back, its parts' labels and how many of its images are context.
 */
export function contextWrapper(tag: string) {
  const block = new RegExp(`^\\s*<${tag}>([\\s\\S]*?)<\\/${tag}>\\s*`);
  return {
    wrap: (text: string, context?: string) => (context?.trim() ? `<${tag}>\n${context.trim()}\n</${tag}>\n\n${text}` : text),
    strip: (text: string) => text.replace(block, ""),
    read: (text: string): { labels: string[]; images: number } => {
      const inner = block.exec(text)?.[1];
      if (!inner) return { labels: [], images: 0 };
      const labels = [...inner.matchAll(/<(?:on-screen|from-app) label="([^"]*)">/g)].map((m) => m[1]).filter(Boolean);
      const n = CONTEXT_IMAGES.exec(inner);
      return { labels, images: n ? Number(n[1] ?? 1) : 0 };
    },
  };
}

/** Where a message was sent from, as a line in `tag` ahead of its words that Claude reads; and how to read it back off. */
export function fromWrapper(tag: string) {
  const line = new RegExp(`^\\s*<${tag}>([^<\\n]*)<\\/${tag}>\\s*`);
  return {
    wrap: (text: string, from?: string) => (from?.trim() ? `<${tag}>${from.trim().replace(/[<\n]/g, " ")}</${tag}>\n${text}` : text),
    read: (text: string): { text: string; from?: string } => {
      const m = line.exec(text);
      return m ? { text: text.slice(m[0].length), from: m[1].trim() || undefined } : { text };
    },
  };
}

export function rowMaker(
  keep: KeepBlock,
  stripContext: (text: string) => string,
  readFrom: (text: string) => { text: string; from?: string } = (text) => ({ text }),
  readContext: (text: string) => { labels: string[]; images: number } = () => ({ labels: [], images: 0 }),
) {
  /** The images in a message or a tool's result, kept so the screens can draw them. */
  function imagesOf(content: unknown): ChatImage[] | undefined {
    const found = blocks(content)
      .filter((b) => b.type === "image")
      .map((b) => keep(b.source))
      .filter((i): i is ChatImage => Boolean(i));
    return found.length ? found : undefined;
  }

  /** A reply's model (its message's `model`), skipping the CLI's own made-up messages. */
  const modelOf = (message: unknown): string | undefined => {
    const m = (message as { model?: unknown } | undefined)?.model;
    return typeof m === "string" && m && m !== "<synthetic>" ? m : undefined;
  };

  /** A divider row when a reply's model isn't the one before it. */
  function switched(id: string, before: string | undefined, now: string | undefined): ChatItem[] {
    return before && now && before !== now ? [{ kind: "model", id: `${id}:model`, from: before, to: now }] : [];
  }

  function assistantItems(id: string, content: unknown, toolState: "running" | "done"): ChatItem[] {
    return blocks(content).flatMap((b, i): ChatItem[] => {
      if (b.type === "text" && b.text?.trim()) return [{ kind: "claude", id: `${id}:${i}`, text: b.text }];
      if (isToolUse(b)) {
        // A block (await_feedback, AskUserQuestion) draws as itself, waiting until its result says how it ended.
        const block = blockOf(b.name!, b.id!, b.input);
        return [{ kind: "tool", id: b.id!, name: b.name!, detail: detailOf(b.input), state: toolState, ...(block ? { block } : {}) }];
      }
      return [];
    });
  }

  /** Tool results land on their tool rows, stamped `at` (when they came back). */
  function withResults(items: ChatItem[], content: unknown, at?: string): ChatItem[] {
    const results = new Map(blocks(content).filter((b) => b.type === "tool_result" || b.type.endsWith("_tool_result")).map((b) => [b.tool_use_id, b]));
    if (!results.size) return items;
    return items.map((it) => {
      const r = it.kind === "tool" ? results.get(it.id) : undefined;
      if (!r || it.kind !== "tool") return it;
      const text = textOf(r.content);
      // One answered live keeps how the host said it; one read back takes its outcome from the result.
      const outcome = it.block?.state === "waiting" ? outcomeFrom(it.block, text, r.is_error) : undefined;
      const block = it.block && (outcome ? settled(it.block, outcome) : it.block);
      return { ...it, state: r.is_error ? "error" : "done", result: text.length > 800 ? `${text.slice(0, 800)}…` : text || undefined, images: imagesOf(r.content), ...(block ? { block } : {}), ...(at ? { at } : {}) };
    });
  }

  /** The conversation so far, from the end of the session's transcript (transcript.ts's transcriptTail), when it's shown or picked back up. */
  function fromTranscript(msgs: TranscriptEntry[]): ChatItem[] {
    let items: ChatItem[] = [];
    let model: string | undefined;
    for (const m of msgs) {
      const content = (m.message as { content?: unknown } | undefined)?.content;
      if (m.type === "system") items.push({ kind: "note", id: m.uuid, text: "Earlier messages were compacted to make room." });
      else if (m.type === "assistant") {
        const now = modelOf(m.message);
        items.push(...switched(m.uuid, model, now), ...assistantItems(m.uuid, content, "done"));
        model = now ?? model;
      }
      else if (m.type === "user") {
        let from: string | undefined;
        const context: string[] = [];
        let contextImages = 0;
        const said = blocks(content)
          .filter((b) => b.type === "text")
          .map((b) => {
            if (b.text === undefined) return undefined;
            const c = readContext(b.text);
            context.push(...c.labels);
            contextImages += c.images;
            const r = readFrom(stripContext(b.text));
            from ??= r.from;
            return r.text;
          })
          .filter(typed);
        // The app's context images went last; they aren't the person's.
        const all = imagesOf(content);
        const images = all && contextImages ? all.slice(0, Math.max(0, all.length - contextImages)) : all;
        if (said.length || images?.length) items.push({ kind: "you", id: m.uuid, text: said.join("\n"), images: images?.length ? images : undefined, ...(from ? { from } : {}), ...(context.length ? { context } : {}) });
        items = withResults(items, content, m.timestamp);
      }
    }
    return items.slice(-MAX_ITEMS);
  }

  /** The model the last reply in a transcript came from. */
  const lastModel = (msgs: TranscriptEntry[]): string | undefined => {
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].type === "assistant") {
      const m = modelOf(msgs[i].message);
      if (m) return m;
    }
    return undefined;
  };

  return { imagesOf, assistantItems, withResults, fromTranscript, modelOf, switched, lastModel };
}
