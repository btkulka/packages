import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FetchLike } from "@btkulka/http-kit";
import {
  ANTHROPIC_DEFAULT_MODEL,
  anthropicChat,
  anthropicJson,
  anthropicMessages,
  anthropicToolUses,
  type AnthropicConfig,
} from "./anthropic.js";
import { LlmError } from "./errors.js";
import { fakeFetch, hangingFetch, json } from "./test-helpers.js";

const message = (text: string, extra: Record<string, unknown> = {}) =>
  json({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    usage: { input_tokens: 12, output_tokens: 4, cache_read_input_tokens: 100, cache_creation_input_tokens: 7 },
    ...extra,
  });

const apiError = (status: number, type: string, msg: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ type: "error", error: { type, message: msg } }), { status, headers: { "Content-Type": "application/json", ...headers } });

const cfg = (f: unknown, extra: Partial<AnthropicConfig> = {}): AnthropicConfig => ({
  apiKey: "sk-test",
  fetch: f as FetchLike,
  baseDelayMs: 1,
  random: () => 0,
  ...extra,
});

describe("anthropicMessages", () => {
  it("posts to /v1/messages with the key, version and body, and returns text, usage and the raw reply", async () => {
    const f = fakeFetch(() => message("Hello"));
    const r = await anthropicMessages(cfg(f), { system: "Be brief.", messages: [{ role: "user", content: "Hi" }], maxTokens: 50 });
    assert.equal(f.sent[0].url, "https://api.anthropic.com/v1/messages");
    assert.equal(f.sent[0].method, "POST");
    assert.equal(f.sent[0].headers["x-api-key"], "sk-test");
    assert.equal(f.sent[0].headers["anthropic-version"], "2023-06-01");
    assert.equal(f.sent[0].headers["anthropic-dangerous-direct-browser-access"], undefined);
    assert.deepEqual(f.sent[0].body, { model: ANTHROPIC_DEFAULT_MODEL, max_tokens: 50, system: "Be brief.", messages: [{ role: "user", content: "Hi" }] });
    assert.equal(r.text, "Hello");
    assert.equal(r.id, "msg_1");
    assert.equal(r.stopReason, "end_turn");
    assert.deepEqual(r.usage, { in: 12, out: 4, cacheRead: 100, cacheWrite: 7 });
  });

  it("passes tools, tool_choice, betas, extra fields and the browser header through, and leaves out an empty system", async () => {
    const f = fakeFetch(() =>
      json({ content: [{ type: "tool_use", id: "t1", name: "draft", input: { a: 1 } }], stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 } }),
    );
    const tools = [{ name: "draft", input_schema: { type: "object" } }];
    const r = await anthropicMessages(cfg(f, { baseUrl: "http://proxy/", betas: ["a-1", "b-2"], browser: true, model: "claude-haiku-5-5" }), {
      system: "",
      messages: [{ role: "user", content: [{ type: "text", text: "go" }] }],
      tools,
      toolChoice: { type: "auto" },
      temperature: 0.5,
      extra: { thinking: { type: "adaptive" } },
    });
    assert.equal(f.sent[0].url, "http://proxy/v1/messages");
    assert.equal(f.sent[0].headers["anthropic-beta"], "a-1,b-2");
    assert.equal(f.sent[0].headers["anthropic-dangerous-direct-browser-access"], "true");
    assert.deepEqual(f.sent[0].body, {
      model: "claude-haiku-5-5",
      max_tokens: 16000,
      messages: [{ role: "user", content: [{ type: "text", text: "go" }] }],
      temperature: 0.5,
      tools,
      tool_choice: { type: "auto" },
      thinking: { type: "adaptive" },
    });
    assert.equal(r.text, "");
    assert.deepEqual(anthropicToolUses(r, "draft"), [{ id: "t1", name: "draft", input: { a: 1 } }]);
    assert.deepEqual(anthropicToolUses(r, "other"), []);
  });

  it("retries a 529 and a 500, then answers", async () => {
    const f = fakeFetch((_r, n) => (n === 0 ? apiError(529, "overloaded_error", "Overloaded") : n === 1 ? new Response("oops", { status: 500 }) : message("ok")));
    const r = await anthropicMessages(cfg(f), { messages: [{ role: "user", content: "x" }] });
    assert.equal(r.text, "ok");
    assert.equal(f.sent.length, 3);
  });

  it("waits out retry-after (seconds) on a 529, and retry-after-ms first when both are sent", async () => {
    const f = fakeFetch((_r, n) => (n === 0 ? apiError(529, "overloaded_error", "Overloaded", { "retry-after": "0.05" }) : message("ok")));
    const t0 = Date.now();
    await anthropicMessages(cfg(f), { messages: [{ role: "user", content: "x" }] });
    assert.ok(Date.now() - t0 >= 45, "waited for retry-after");

    const g = fakeFetch((_r, n) => (n === 0 ? apiError(429, "rate_limit_error", "slow down", { "retry-after": "30", "retry-after-ms": "20" }) : message("ok")));
    const t1 = Date.now();
    await anthropicMessages(cfg(g), { messages: [{ role: "user", content: "x" }] });
    assert.ok(Date.now() - t1 < 5_000, "used retry-after-ms, not 30 s");
  });

  it("gives up after `attempts`, as an http LlmError with the API's error type and message", async () => {
    const f = fakeFetch(() => apiError(529, "overloaded_error", "Overloaded"));
    await assert.rejects(anthropicMessages(cfg(f, { attempts: 2 }), { messages: [{ role: "user", content: "x" }] }), (e: LlmError) => {
      assert.ok(e instanceof LlmError);
      assert.equal(e.kind, "http");
      assert.equal(e.status, 529);
      assert.equal(e.message, "Anthropic 529: overloaded_error: Overloaded");
      assert.match(e.body ?? "", /overloaded_error/);
      return true;
    });
    assert.equal(f.sent.length, 2);
  });

  it("never retries a 400, and obeys x-should-retry", async () => {
    const f = fakeFetch(() => apiError(400, "invalid_request_error", "bad"));
    await assert.rejects(anthropicMessages(cfg(f), { messages: [{ role: "user", content: "x" }] }), { kind: "http", status: 400 });
    assert.equal(f.sent.length, 1);

    const g = fakeFetch(() => apiError(500, "api_error", "no", { "x-should-retry": "false" }));
    await assert.rejects(anthropicMessages(cfg(g), { messages: [{ role: "user", content: "x" }] }), { kind: "http", status: 500 });
    assert.equal(g.sent.length, 1);
  });

  it("times out per attempt, retries, and reports the timeout; an abort is never retried", async () => {
    let n = 0;
    const counting = ((url: string, init?: RequestInit) => {
      n++;
      return hangingFetch(url, init);
    }) as unknown;
    await assert.rejects(anthropicMessages(cfg(counting, { timeoutMs: 20, attempts: 2 }), { messages: [{ role: "user", content: "x" }] }), {
      kind: "timeout",
      message: "Anthropic timed out after 20ms",
    });
    assert.equal(n, 2);

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 10);
    await assert.rejects(anthropicMessages(cfg(hangingFetch), { messages: [{ role: "user", content: "x" }], signal: ac.signal }), { kind: "aborted" });
  });

  it("calls a 2xx that isn't a message a bad-response", async () => {
    const f = fakeFetch(() => json({ hello: 1 }));
    await assert.rejects(anthropicMessages(cfg(f), { messages: [{ role: "user", content: "x" }] }), { kind: "bad-response" });
  });
});

describe("anthropicChat", () => {
  it("joins system-role messages into the system prompt and returns ChatResult plus stopReason", async () => {
    const f = fakeFetch(() => message("hi"));
    const r = await anthropicChat(cfg(f), {
      model: "claude-opus-5-5",
      system: "A",
      messages: [
        { role: "system", content: "B" },
        { role: "user", content: "u" },
      ],
    });
    assert.deepEqual(f.sent[0].body, { model: "claude-opus-5-5", max_tokens: 16000, system: "A\n\nB", messages: [{ role: "user", content: "u" }] });
    assert.deepEqual(r, { text: "hi", usage: { in: 12, out: 4, cacheRead: 100, cacheWrite: 7 }, model: "claude-sonnet-5-5", stopReason: "end_turn" });
  });

  it("throws empty with the stop reason, or returns '' with allowEmpty", async () => {
    const f = fakeFetch(() => message("", { stop_reason: "refusal" }));
    await assert.rejects(anthropicChat(cfg(f), { messages: [{ role: "user", content: "u" }] }), {
      kind: "empty",
      message: "Anthropic returned no content (stop_reason refusal)",
    });
    const r = await anthropicChat(cfg(f), { messages: [{ role: "user", content: "u" }], allowEmpty: true });
    assert.equal(r.text, "");
  });
});

describe("anthropicJson", () => {
  it("reads JSON out of a fenced reply", async () => {
    const f = fakeFetch(() => message('Here:\n```json\n{"name":"Ada","tags":["a"]}\n```'));
    const r = await anthropicJson<{ name: string }>(cfg(f), { messages: [{ role: "user", content: "u" }] });
    assert.deepEqual(r.value, { name: "Ada", tags: ["a"] });
    assert.equal(r.usage.out, 4);
  });

  it("throws bad-response, naming max_tokens, when there's no JSON", async () => {
    const f = fakeFetch(() => message('{"name": "Ad', { stop_reason: "max_tokens" }));
    await assert.rejects(anthropicJson(cfg(f), { messages: [{ role: "user", content: "u" }] }), (e: LlmError) => {
      assert.equal(e.kind, "bad-response");
      assert.match(e.message, /cut off at max_tokens/);
      return true;
    });
  });
});

describe("the anthropic entry", () => {
  it("loads no node:* module and nothing from the Node-only files", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const seen = new Set<string>();
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/^\s*(?:import|export)\b[^;]*?from\s*["']([^"']+)["']/gm)) {
        const spec = m[1]!;
        assert.ok(!spec.startsWith("node:"), `${file} imports ${spec}`);
        if (spec.startsWith(".")) walk(join(dirname(file), spec));
        else assert.equal(spec, "@btkulka/http-kit", `${file} imports ${spec}`);
      }
    };
    walk(join(here, "anthropic.js"));
    assert.ok(seen.size > 1);
  });
});
