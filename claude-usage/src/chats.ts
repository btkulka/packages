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
      return { id: c.uuid!, title: c.name || "Untitled chat", start: c.created_at, end: c.updated_at, msgs, days };
    })
    .filter((c) => c.msgs > 0);
}
