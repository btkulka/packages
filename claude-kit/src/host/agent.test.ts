import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { ChatHost, type ChatAgent } from "./index.js";

async function until(check: () => boolean) {
  for (let n = 0; n < 200 && !check(); n++) await pause(5);
  assert.ok(check());
}

test("alternate agents use the shared inbox, stop, permissions, settings and past chats", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "agent-"));
  const resumed: Array<string | undefined> = [];
  let stop = () => {};
  const agent: ChatAgent = {
    id: "sample", name: "Sample", policy: "Ask",
    async history(id) {
      assert.equal(id, "thread");
      return [{ id: "history", role: "assistant", parts: [{ type: "text", text: "restored" }] }];
    },
    connect(o) {
      resumed.push(o.resume);
      return {
        ready: Promise.resolve({ id: "thread", model: "a", models: [{ value: "a", name: "A" }] }),
        close() {}, async interrupt() { stop(); },
        async turn(parts) {
          const prompt = parts[0];
          assert.equal(prompt.type, "text");
          if (prompt.text === "wait") return new Promise<void>(done => { stop = done; });
          if (prompt.text === "ask") assert.equal(await o.approve("Allow?", {}, new AbortController().signal), false);
          o.emit({ type: "delta", text: "ok" });
          o.emit({ type: "message", id: prompt.text, text: "ok" });
        },
      };
    },
  };
  const make = () => new ChatHost({ app: "test", dataDir, folder: dataDir, model: "opus",
    sdk: async () => ({ listSessions: async () => [] }), agents: [agent] });
  let host = make();
  try {
    const id = host.chatState().id;
    assert.throws(() => host.configure(id, { agent: "unknown" }));
    host.configure(id, { agent: agent.id });
    assert.equal(host.chatState().pickedModel, "");
    host.configure(id, { agent: "claude" });
    assert.equal(host.chatState().pickedModel, "opus");
    host.configure(id, { agent: agent.id });
    await host.send("ask");
    await until(() => host.chatState().asks.length === 1);
    assert.equal(host.chatState().asks[0].canAlways, false);
    host.answer(host.chatState().asks[0].id, "deny");
    await until(() => host.chatState().status === "ready");
    assert.throws(() => host.configure(id, { agent: "claude" }));
    assert.throws(() => host.configure(id, { mode: "bypassPermissions" }));
    assert.throws(() => host.terminal(id));
    host.configure(id, { model: "a" });
    host.defaultsChanged({ model: "sonnet" });
    assert.equal(host.chatState().pickedModel, "a");
    await host.send("wait");
    await pause(5);
    await host.stop();
    await until(() => host.chatState().status === "ready");
    host.close();
    host.dispose();
    host = make();
    const result = await host.past({ query: "Sample" });
    assert.equal(result.chats[0].sessionId, "sample:thread");
    await host.load(result.chats[0].sessionId);
    await until(() => host.chatState().items.some(i => i.kind === "claude" && i.text === "restored"));
    await host.send("again");
    await until(() => host.chatState().status === "ready");
    assert.deepEqual(resumed, [undefined, "thread"]);
  } finally { host.dispose(); rmSync(dataDir, { recursive: true, force: true }); }
});
