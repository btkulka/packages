import type { AgentMessage, AgentOptions, AgentPart, AgentSession, ChatAgent } from "@btkulka/claude-kit/host";
import { rpc, type Wire } from "./rpc.js";

export interface CodexConfig {
  binary?: string;
  privateCase?: boolean;
  singlePrompt?: boolean;
  /** A single read-only turn, without a saved conversation. */
  outputSchema?: Record<string, unknown>;
  instructions?: string;
  benhaus?: () => { url: string; token: string } | undefined;
}

function readMessages(turns: Wire[]): AgentMessage[] {
  const out: AgentMessage[] = [];
  for (const turn of turns) for (const item of turn.items ?? []) {
    if (item.type === "agentMessage") out.push({ id: item.id, role: "assistant", parts: [{ type: "text", text: item.text }] });
    if (item.type !== "userMessage") continue;
    const parts: AgentPart[] = [];
    for (const p of item.content) {
      if (p.type === "text") parts.push({ type: "text", text: p.text });
      if (p.type === "image") {
        const match = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(p.url ?? "");
        if (match) parts.push({ type: "image", mime: match[1], data: match[2] });
      }
    }
    out.push({ id: item.id, role: "user", parts });
  }
  return out.slice(-400);
}

export function codexAgent(config: CodexConfig = {}): ChatAgent {
  return {
    id: "codex", name: "Codex", policy: "Can edit workspace files. Asks before requesting more access.",
    async history(threadId) {
      const client = rpc(config.binary);
      try {
        await client.initialize();
        const { thread } = await client.call("thread/read", { threadId, includeTurns: true });
        return readMessages(thread.turns ?? []);
      } finally { client.close(); }
    },
    connect: options => connect(config, options),
  };
}

function connect(config: CodexConfig, o: AgentOptions): AgentSession {
  const endpoint = config.benhaus?.();
  const client = rpc(config.binary, endpoint ? { BENHAUS_CHAT_AUTH: "Bearer " + endpoint.token } : {});
  const defaultEfforts = new Map<string, string>();
  const asks = new Map<string, AbortController>();
  let threadId: string;
  let turnId: string | undefined;
  let stopped = false;
  let finish: ((error?: Error) => void) | undefined;
  let disconnected: Error | undefined;
  const cancelAsks = () => {
    for (const controller of asks.values()) controller.abort();
    asks.clear();
  };
  client.events.end = error => {
    disconnected = error;
    cancelAsks();
    finish?.(error);
  };
  client.events.request = async (method, p, id) => {
    if (config.privateCase) {
      if (method === "item/permissions/requestApproval") return { permissions: {}, scope: "turn" };
      return { decision: "decline" };
    }
    if (!threadId || p.threadId !== threadId || !finish || stopped || (turnId && p.turnId && p.turnId !== turnId)) throw new Error("Inactive turn");
    if (method === "item/permissions/requestApproval") return { permissions: {}, scope: "turn" };
    if (method !== "item/commandExecution/requestApproval" && method !== "item/fileChange/requestApproval")
      throw new Error("Unsupported request");
    const controller = new AbortController();
    asks.set(id, controller);
    try {
      const title = p.networkApprovalContext ? "Allow Codex network access?" :
        p.command ? "Allow Codex to run this command?" : "Allow Codex to edit files?";
      const { command, cwd, grantRoot, reason, networkApprovalContext, additionalPermissions } = p;
      const allow = await o.approve(title, { command, cwd, grantRoot, reason, networkApprovalContext, additionalPermissions }, controller.signal);
      return { decision: allow && !controller.signal.aborted ? "accept" : "decline" };
    } finally { asks.delete(id); }
  };
  client.events.notify = (method, p) => {
    if (method === "serverRequest/resolved") asks.get(String(p.requestId))?.abort();
    if (!threadId || p.threadId !== threadId || !finish) return;
    if (turnId && (p.turnId ?? p.turn?.id) && (p.turnId ?? p.turn?.id) !== turnId) return;
    const i = p.item;
    if (method === "item/agentMessage/delta") o.emit({ type: "delta", text: p.delta });
    if (method === "item/started") {
      const text = i.type === "commandExecution" ? i.command : i.type === "fileChange" ? "Editing files" :
        i.type === "mcpToolCall" ? i.server + " · " + i.tool : undefined;
      if (text) o.emit({ type: "activity", text: i.type === "commandExecution" ? "Running a command" : text });
    }
    if (method === "item/completed") {
      o.emit({ type: "activity" });
      if (i.type === "agentMessage" && i.text) o.emit({ type: "message", id: i.id, text: i.text });
    }
    if (method === "turn/completed") {
      cancelAsks();
      finish(p.turn.status === "failed" ? new Error(p.turn.error?.message ?? "Codex turn failed.") : undefined);
    }
  };
  const ready = (async () => {
    await client.initialize();
    const account = await client.call("account/read", { refreshToken: false });
    if (!account.account && account.requiresOpenaiAuth)
      throw new Error("Run codex login on this computer, choose ChatGPT, then retry your message.");
    const settings = endpoint ? { shell_environment_policy: { exclude: ["BENHAUS_CHAT_AUTH"] }, mcp_servers: { benhaus: {
      url: endpoint.url, env_http_headers: { Authorization: "BENHAUS_CHAT_AUTH" },
      http_headers: { "X-Benhaus-Chat": o.chatId },
    } } } : undefined;
    const privateSettings: Wire = {};
    if (config.privateCase || config.singlePrompt) {
      const current = await client.call("config/read", { includeLayers: false, cwd: o.cwd });
      const configured = current.config ?? {};
      privateSettings.mcp_servers = Object.fromEntries(Object.keys(configured.mcp_servers ?? {}).map(name => [name, { enabled: false }]));
      privateSettings.plugins = Object.fromEntries(Object.keys(configured.plugins ?? {}).map(name => [name, { enabled: false }]));
      privateSettings.features = { apps: false };
      privateSettings.web_search = "disabled";
      privateSettings.sandbox_workspace_write = { network_access: false };
    }
    const params = {
      threadId: o.resume, cwd: o.cwd, model: o.model, developerInstructions: config.instructions,
      sandbox: config.outputSchema || config.singlePrompt ? "read-only" : "workspace-write",
      approvalPolicy: config.outputSchema || config.singlePrompt ? "never" : "on-request",
      ephemeral: config.outputSchema || config.singlePrompt ? true : undefined,
      approvalsReviewer: "user", config: config.privateCase || config.singlePrompt ? privateSettings : settings,
    };
    // A recently closed server may still be releasing its thread lock.
    const start = () => client.call(o.resume ? "thread/resume" : "thread/start", params);
    const result = await start().catch(async (error: Error) => {
      if (!o.resume || !error.message.includes("active writer")) throw error;
      await new Promise(resolve => setTimeout(resolve, 750));
      return start();
    });
    threadId = result.thread.id;
    const { data } = await client.call("model/list", { limit: 100 });
    for (const m of data as Wire[]) if (m.defaultReasoningEffort) defaultEfforts.set(String(m.model || m.id), String(m.defaultReasoningEffort));
    const models = (data as Wire[]).filter(m => !m.hidden).map(m => ({ value: String(m.model || m.id), name: String(m.displayName || m.id), efforts: (m.supportedReasoningEfforts ?? []).map((e: Wire) => e.reasoningEffort).filter((e: string) => ["minimal", "low", "medium", "high", "xhigh", "max"].includes(e)) }));
    return { id: threadId, model: String(result.model), models };
  })();
  async function interrupt() {
    stopped = true;
    cancelAsks();
    if (turnId) await client.call("turn/interrupt", { threadId, turnId }).catch(() => client.close());
  }
  return {
    ready, interrupt, close: () => client.close(),
    async turn(parts, model, settings = o.settings) {
      const info = await ready;
      if (disconnected) throw disconnected;
      if (stopped) { stopped = false; return; }
      const input = parts.map(p => p.type === "text" ? { ...p, text_elements: [] } :
        { type: "image", url: "data:" + p.mime + ";base64," + p.data });
      try {
        await new Promise<void>((resolve, reject) => {
          const complete = (error?: Error) => error ? reject(error) : resolve();
          finish = complete;
          void client.call("turn/start", { threadId, input, outputSchema: config.outputSchema, model: model || info.model,
            effort: settings?.effort || defaultEfforts.get(model || info.model) || null,
            approvalPolicy: config.privateCase || config.singlePrompt || config.outputSchema ? "never" : settings?.approvalPolicy === "auto-review" ? "on-request" : settings?.approvalPolicy ?? "on-request",
            approvalsReviewer: settings?.approvalPolicy === "auto-review" && !config.privateCase ? "auto_review" : "user" }).then(({ turn }) => {
            if (finish !== complete) return;
            turnId = turn.id;
            if (stopped) void interrupt();
          }).catch(reject);
        });
      } finally {
        finish = undefined;
        turnId = undefined;
        stopped = false;
        cancelAsks();
      }
    },
  };
}
