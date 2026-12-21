// Provider contract. Only this bridge knows the legacy transcript and inbox formats.
import type { ChatSettings } from "../types.js";
import type { QueryLike, Said, SdkMessage, SdkUserMessage } from "./sdk.js";
import type { TranscriptEntry } from "./transcript.js";

export type AgentPart = { type: "text"; text: string } | { type: "image"; mime: string; data: string };
export type AgentMessage = { id: string; role: "user" | "assistant"; parts: AgentPart[] };
export type AgentEvent =
  | { type: "delta"; text: string }
  | { type: "message"; id: string; text: string }
  | { type: "activity"; text?: string };
export interface AgentOptions {
  chatId: string;
  cwd: string;
  resume?: string;
  model?: string;
  settings?: ChatSettings;
  emit(event: AgentEvent): void;
  approve(title: string, details: Record<string, unknown>, signal: AbortSignal): Promise<boolean>;
}
export interface AgentSession {
  ready: Promise<{ id: string; model: string; models: { value: string; name: string; efforts?: import("../types.js").AgentEffort[] }[] }>;
  turn(parts: AgentPart[], model?: string, settings?: ChatSettings): Promise<void>;
  interrupt(): Promise<void>;
  close(): void;
}
export interface ChatAgent {
  id: string;
  name: string;
  policy: string;
  connect(options: AgentOptions): AgentSession;
  history(id: string): Promise<AgentMessage[]>;
}

export function transcript(messages: AgentMessage[]): TranscriptEntry[] {
  return messages.map(({ id, role, parts }) => ({
    uuid: id, type: role,
    message: { content: parts.map(p => p.type === "text" ? p :
      { type: "image", source: { type: "base64", media_type: p.mime, data: p.data } }) },
  }));
}

function parts(content: Said): AgentPart[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return content.map(p => {
    if (p.type === "text") return { type: "text", text: String(p.text) };
    const image = p.source as { media_type: string; data: string };
    return { type: "image", mime: image.media_type, data: image.data };
  });
}

export function agentQuery(agent: ChatAgent, options: AgentOptions, inbox: AsyncIterable<SdkUserMessage> & { pending(): number }): QueryLike {
  const session = agent.connect(options);
  let model = options.model;
  let settings = options.settings ?? {};
  return {
    async *[Symbol.asyncIterator](): AsyncGenerator<SdkMessage> {
      try {
        const info = await session.ready;
        yield { type: "system", subtype: "init", session_id: info.id, model: info.model, permissionMode: "default" };
        for await (const prompt of inbox) {
          await session.turn(parts(prompt.message.content), model, settings);
          yield { type: "result", subtype: "success", queued_turn_count: inbox.pending() };
        }
      } finally { session.close(); }
    },
    initializationResult: async () => ({ models: (await session.ready).models.map(m => ({ value: m.value, displayName: m.name, efforts: m.efforts })) }),
    setAgentSettings: patch => { settings = { ...settings, ...patch }; },
    interrupt: () => session.interrupt(),
    close: () => session.close(),
    async setModel(value) { model = value; },
    async setPermissionMode() { throw new Error("This agent controls its own permissions."); },
  };
}
