// claude.ai chats from its data export (Settings › Privacy › Export data: conversations.json, alone or in a zip). The
// export has no token counts, so each chat's tokens are estimated from its text: about four characters a token, each
// reply reading the chat before it (cache reads, the newest message as fresh input) and writing its own text.

import { dayOf } from "./periods.js";
import { addTok, zeroTok, type Tok } from "./prices.js";

export interface ExportMessage {
  sender?: string;
  text?: string;
  created_at?: string;
  content?: { type?: string; text?: string; name?: string; input?: unknown; content?: unknown }[];
  attachments?: { extracted_content?: string }[];
}
export interface ExportChat {
  uuid?: string;
  name?: string;
  created_at?: string;
  updated_at?: string;
  /** claude.ai's own summary of the chat (newer exports). */
  summary?: string;
  chat_messages?: ExportMessage[];
}

/** A chat's estimated tokens by day (priced later as whichever model chats are taken to be). */
export interface EstimatedChat {
  id: string;
  title: string;
  start?: string;
  end?: string;
  msgs: number;
  days: Record<string, Tok>;
  /** The start of claude.ai's summary, for sorting it into a project. */
  summary?: string;
}

/** About four characters a token. */
const estimate = (chars: number) => Math.ceil(chars / 4);
function messageChars(m: ExportMessage): number {
  const parts = m.content?.length ? m.content.map((c) => (c.text ?? "") + (c.input ? JSON.stringify(c.input) : "") + (c.content ? JSON.stringify(c.content) : "")).join("") : (m.text ?? "");
  return parts.length + (m.attachments ?? []).reduce((s, a) => s + (a.extracted_content?.length ?? 0), 0);
}

/** The chats' estimated tokens. */
export function estimateChats(list: ExportChat[]): EstimatedChat[] {
  return list
    .filter((c) => c.uuid && c.chat_messages?.length)
    .map((c) => {
      const days: Record<string, Tok> = {};
      let context = 0;
      let last = 0;
      let msgs = 0;
      for (const m of c.chat_messages!) {
        const n = estimate(messageChars(m));
        if (m.sender === "assistant") {
          const day = dayOf(new Date(m.created_at ?? c.created_at ?? Date.now()));
          addTok((days[day] ??= zeroTok()), { cr: Math.max(0, context - last), in: last, out: n });
          msgs++;
        } else last = n;
        context += n;
      }
      const summary = c.summary?.trim().replace(/\s+/g, " ").slice(0, 500);
      return { id: c.uuid!, title: c.name || "Untitled chat", start: c.created_at, end: c.updated_at, msgs, days, ...(summary && { summary }) };
    })
    .filter((c) => c.msgs > 0);
}

/** A claude.ai Project from its export (projects/<uuid>.json): what it's for, in its own words. */
export interface ExportProject {
  uuid: string;
  name: string;
  description?: string;
  instructions?: string;
}

/**
 * claude.ai Projects from its export's projects/<uuid>.json files (or one projects.json array), the starter project
 * left out. The export doesn't say which chats are in a Project, so these are hints for sorting, not assignments.
 */
export function readExportProjects(docs: unknown[]): ExportProject[] {
  const out: ExportProject[] = [];
  const take = (o: unknown) => {
    if (!o || typeof o !== "object") return;
    const p = o as { uuid?: unknown; name?: unknown; description?: unknown; prompt_template?: unknown; is_starter_project?: unknown };
    if (typeof p.uuid !== "string" || p.is_starter_project === true) return;
    const clip = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().replace(/\s+/g, " ").slice(0, n) : undefined);
    const name = clip(p.name, 120);
    const description = clip(p.description, 400);
    const instructions = clip(p.prompt_template, 600);
    if (!name && !description && !instructions) return;
    out.push({ uuid: p.uuid, name: name ?? "Untitled project", ...(description && { description }), ...(instructions && { instructions }) });
  };
  for (const d of docs) (Array.isArray(d) ? d : [d]).forEach(take);
  return out;
}
