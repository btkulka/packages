# @btkulka/chatgpt-kit

A Node adapter for Codex app-server. Use the local Codex sign-in. Run `codex login` first if necessary. Set `CODEX_BIN` to an absolute executable path to override discovery. The Mac build also checks the CLI bundled with ChatGPT.

```ts
import { ChatHost } from "@btkulka/claude-kit/host";
import { codexAgent } from "@btkulka/chatgpt-kit";

const host = new ChatHost({
  app: "example", dataDir, folder,
  sdk: () => import("@anthropic-ai/claude-agent-sdk"),
  agents: [codexAgent()],
});
host.configure(host.chatState().id, { agent: "codex" });
```

The shared ChatProvider, ChatPanel and ChatTab exports in `@btkulka/claude-kit/react` use the host's agent list. Existing consumers keep the original exports. Each additional ChatAgent supplies a name, permission description, history reader and session factory. Sessions report models and stream text, activity and finished messages. ChatHost handles the UI, message queue, approval prompts, stop and persistence. The existing Claude SDK path retains its hooks, blocks, slash commands and terminal support.

Codex uses workspace-write with on-request approvals. Command and file approvals apply once. Unsupported requests fail closed. Only Codex chats created in this host are indexed in Past chats. The model-kit adapter uses a separate ephemeral, read-only turn with a JSON output schema.

Build claude-kit before this package. Run `npm test` for a local protocol check with a fake executable.
