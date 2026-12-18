/**
 * The Anthropic Messages API (`POST /v1/messages`) over plain fetch, for places the SDK doesn't fit:
 * a Cloudflare Worker, a browser page, a script that wants llm-kit's errors and JSON helpers.
 *
 * Built on http-kit: a per-attempt timeout, the caller's AbortSignal, and retries on 408, 409, 429,
 * 5xx (529 "overloaded" included), timeouts and dropped connections, waiting out `retry-after-ms` /
 * `retry-after` when the API sends one and backing off with jitter when it doesn't. The API's
 * `x-should-retry` header overrides that choice either way.
 *
 * Browser- and Worker-safe: no node:* imports. Import it from "@btkulka/llm-kit/anthropic".
 * Not covered: streaming (SSE) and the SDK's typed helpers. Tools, thinking, caching and any other
 * request field pass through untouched (`tools`, `toolChoice`, `extra`).
 */
import { HttpError, defaultFetch, retryAfterSeconds, retryDelay, send, sleep, type FetchLike, type SendResult } from "@btkulka/http-kit";
import { withEmptyRetries } from "./chat-common.js";
import { LlmError } from "./errors.js";
import { parseJsonLoose, type JsonKind } from "./json.js";
import type { ChatMessage, ChatRequest, ChatResult, Usage } from "./types.js";

/** Current model ids. Any other id the API knows works too: pass it as `model`. */
export const ANTHROPIC_MODELS = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
} as const;

/** The model used when neither the request nor the config names one. */
export const ANTHROPIC_DEFAULT_MODEL: string = ANTHROPIC_MODELS.sonnet;

export const ANTHROPIC_BASE_URL = "https://api.anthropic.com";
/** The `anthropic-version` header sent unless the config says otherwise. */
export const ANTHROPIC_VERSION = "2023-06-01";
/** Per attempt, body included, unless the config or request says otherwise: the SDK's 10 minutes. */
export const ANTHROPIC_TIMEOUT_MS = 600_000;
/** `max_tokens` when the request doesn't say. A cap, not a spend: you pay for what's generated. */
export const ANTHROPIC_MAX_TOKENS = 16_000;

export interface AnthropicConfig {
  apiKey: string;
  /** Default https://api.anthropic.com. `/v1/messages` is appended. */
  baseUrl?: string;
  /** The default model for requests that don't name one. Default {@link ANTHROPIC_DEFAULT_MODEL}. */
  model?: string;
  /** `anthropic-version`. Default "2023-06-01". */
  version?: string;
  /** Sent as `anthropic-beta`, comma-joined. */
  betas?: string[];
  /** Extra headers, sent last. */
  headers?: Record<string, string>;
  /**
   * Called from a browser page with the key in it: sends `anthropic-dangerous-direct-browser-access: true`,
   * without which the API refuses CORS. Only for a key the page's user owns. Default false.
   */
  browser?: boolean;
  /** Per attempt, body included. Default 600 000 (10 minutes). */
  timeoutMs?: number;
  /** Attempts in all, the first included. Default 3 (the SDK's two retries). */
  attempts?: number;
  /** First backoff wait, doubling each retry. Default 1 000. */
  baseDelayMs?: number;
  /** Ceiling on one backoff wait. Default 30 000. */
  maxDelayMs?: number;
  /** Ceiling on a Retry-After wait. Default 60 000. */
  maxRetryAfterMs?: number;
  /** Chance for the backoff jitter. Default Math.random; tests pass their own. */
  random?: () => number;
  /** Names the API in error messages ("Anthropic 529: …"). Default "Anthropic". */
  label?: string;
  /** A stand-in for global fetch. */
  fetch?: FetchLike;
}

/** A content block as the API sends or takes it: `{ type: "text", text }`, `{ type: "tool_use", id, name, input }`, an image… */
export interface AnthropicContentBlock {
  type: string;
  [field: string]: unknown;
}

export interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | AnthropicContentBlock[];
}

export interface AnthropicRequest {
  /** Default: the config's `model`, else {@link ANTHROPIC_DEFAULT_MODEL}. */
  model?: string;
  /** Default {@link ANTHROPIC_MAX_TOKENS}. */
  maxTokens?: number;
  /** A string or text blocks (with `cache_control`, say). An empty string isn't sent. */
  system?: string | AnthropicContentBlock[];
  messages: AnthropicMessage[];
  /** Only sent when set. Claude Opus 5.5 rejects it, and Sonnet 5.5 and Haiku 5.5 reject any non-default value. */
  temperature?: number;
  stopSequences?: string[];
  /** Passed through as `tools`. */
  tools?: unknown[];
  /** Passed through as `tool_choice`. Current models reject `any` and `{ type: "tool" }`: use `auto`. */
  toolChoice?: unknown;
  /** Any other request fields (`thinking`, `output_config`, `metadata`…), merged in last. */
  extra?: Record<string, unknown>;
  signal?: AbortSignal;
  /** Per attempt. Overrides the config's. */
  timeoutMs?: number;
}

/** Token counts. `in` is the uncached input; cache reads and writes are counted apart, as the API bills them. */
export interface AnthropicUsage extends Usage {
  cacheRead: number;
  cacheWrite: number;
}

export interface AnthropicResponse {
  id: string;
  /** The model that answered. */
  model: string;
  content: AnthropicContentBlock[];
  /** Every text block joined. */
  text: string;
  /** `end_turn`, `max_tokens`, `stop_sequence`, `tool_use`, `pause_turn`, `refusal`… */
  stopReason: string | null;
  usage: AnthropicUsage;
  /** The parsed reply, as sent. */
  raw: Record<string, unknown>;
}

export interface AnthropicToolUse {
  id: string;
  name: string;
  input: unknown;
}

/** One Messages call, with retries. Throws LlmError: `http` (status, body), `timeout`, `aborted`, `unreachable`, `bad-response`. */
export async function anthropicMessages(config: AnthropicConfig, req: AnthropicRequest): Promise<AnthropicResponse> {
  const label = config.label ?? "Anthropic";
  const body: Record<string, unknown> = {
    model: req.model ?? config.model ?? ANTHROPIC_DEFAULT_MODEL,
    max_tokens: req.maxTokens ?? ANTHROPIC_MAX_TOKENS,
  };
  if (typeof req.system === "string" ? req.system : req.system?.length) body.system = req.system;
  body.messages = req.messages;
  if (req.temperature !== undefined) body.temperature = req.temperature;
  if (req.stopSequences?.length) body.stop_sequences = req.stopSequences;
  if (req.tools?.length) body.tools = req.tools;
  if (req.toolChoice !== undefined) body.tool_choice = req.toolChoice;
  if (req.extra) Object.assign(body, req.extra);

  const r = await post(config, label, body, req);
  const j = r.json;
  if (!j || typeof j !== "object" || !Array.isArray((j as { content?: unknown }).content)) {
    throw new LlmError("bad-response", `${label} sent a reply that isn't a message: ${r.text.slice(0, 200)}`, { body: r.text.slice(0, 2000) });
  }
  const raw = j as Record<string, unknown>;
  const content = raw.content as AnthropicContentBlock[];
  const u = (raw.usage ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    id: typeof raw.id === "string" ? raw.id : "",
    model: typeof raw.model === "string" ? raw.model : String(body.model),
    content,
    text: anthropicText(content),
    stopReason: typeof raw.stop_reason === "string" ? raw.stop_reason : null,
    usage: {
      in: num(u.input_tokens),
      out: num(u.output_tokens),
      cacheRead: num(u.cache_read_input_tokens),
      cacheWrite: num(u.cache_creation_input_tokens),
    },
    raw,
  };
}

/** Every text block's text, joined. */
export function anthropicText(content: readonly AnthropicContentBlock[]): string {
  return content
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text as string)
    .join("");
}

/** The `tool_use` blocks in a reply (only those named `name`, when given). */
export function anthropicToolUses(res: Pick<AnthropicResponse, "content">, name?: string): AnthropicToolUse[] {
  return res.content
    .filter((b) => b.type === "tool_use" && (name === undefined || b.name === name))
    .map((b) => ({ id: String(b.id ?? ""), name: String(b.name ?? ""), input: b.input }));
}

/** llm-kit's ChatRequest, with the model optional and a few Anthropic fields. */
export interface AnthropicChatRequest extends Omit<ChatRequest, "model"> {
  model?: string;
  stopSequences?: string[];
  /** Any other request fields (`thinking`, `output_config`…), merged in last. */
  extra?: Record<string, unknown>;
}

export interface AnthropicChatResult extends ChatResult {
  model: string;
  usage: AnthropicUsage;
  stopReason: string | null;
}

/**
 * One text chat turn, the same request shape as `openAiChat` and `ollamaChat`. System-role messages
 * join `system` (after it) in the system prompt. An empty reply retries per `emptyRetries`, then
 * throws `empty` (its message names the stop reason, `refusal` say) unless `allowEmpty`.
 */
export async function anthropicChat(config: AnthropicConfig, req: AnthropicChatRequest): Promise<AnthropicChatResult> {
  const label = config.label ?? "Anthropic";
  const { system, messages } = splitSystem(req.system, req.messages);
  let last: AnthropicChatResult | undefined;
  const result = await withEmptyRetries({ ...req, model: req.model ?? "" }, label, async (temperature) => {
    const r = await anthropicMessages(config, {
      model: req.model,
      maxTokens: req.maxTokens,
      system,
      messages,
      temperature,
      stopSequences: req.stopSequences,
      extra: req.extra,
      signal: req.signal,
      timeoutMs: req.timeoutMs,
    });
    last = { text: r.text, usage: r.usage, model: r.model, stopReason: r.stopReason };
    return last;
  }).catch((e: unknown) => {
    if (e instanceof LlmError && e.kind === "empty" && last?.stopReason && last.stopReason !== "end_turn") {
      throw new LlmError("empty", `${e.message} (stop_reason ${last.stopReason})`);
    }
    throw e;
  });
  return result as AnthropicChatResult;
}

export interface AnthropicJsonRequest extends AnthropicChatRequest {
  /** What to look for in the reply. Default "object". */
  kind?: JsonKind;
}

export interface AnthropicJsonResult<T> extends AnthropicChatResult {
  value: T;
}

/**
 * {@link anthropicChat}, then the reply read as JSON with `parseJsonLoose` (fences, prose around it,
 * light repair). A reply with no JSON throws `bad-response` with the text as `body`.
 */
export async function anthropicJson<T = unknown>(config: AnthropicConfig, req: AnthropicJsonRequest): Promise<AnthropicJsonResult<T>> {
  const r = await anthropicChat(config, req);
  try {
    return { ...r, value: parseJsonLoose<T>(r.text, req.kind ?? "object") };
  } catch (e) {
    const label = config.label ?? "Anthropic";
    const cut = r.stopReason === "max_tokens" ? " (cut off at max_tokens)" : "";
    throw new LlmError("bad-response", `${label} reply has no JSON ${req.kind ?? "object"}${cut}: ${r.text.slice(0, 200)}`, { body: r.text.slice(0, 2000), cause: e });
  }
}

// ── internals ───────────────────────────────────────────────────────────────

function splitSystem(system: string | undefined, messages: ChatMessage[]): { system: string | undefined; messages: AnthropicMessage[] } {
  const sys = [system ?? "", ...messages.filter((m) => m.role === "system").map((m) => m.content)].filter(Boolean);
  return {
    system: sys.length ? sys.join("\n\n") : undefined,
    messages: messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
  };
}

interface Failure {
  err: unknown;
  retry: boolean;
}

async function post(config: AnthropicConfig, label: string, body: Record<string, unknown>, req: AnthropicRequest): Promise<SendResult> {
  const url = `${(config.baseUrl ?? ANTHROPIC_BASE_URL).replace(/\/+$/, "")}/v1/messages`;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-api-key": config.apiKey,
    "anthropic-version": config.version ?? ANTHROPIC_VERSION,
  };
  if (config.betas?.length) headers["anthropic-beta"] = config.betas.join(",");
  if (config.browser) headers["anthropic-dangerous-direct-browser-access"] = "true";
  Object.assign(headers, config.headers);
  const init = { method: "POST", headers, body: JSON.stringify(body) };
  const timeoutMs = req.timeoutMs ?? config.timeoutMs ?? ANTHROPIC_TIMEOUT_MS;
  const attempts = Math.max(1, Math.floor(config.attempts ?? 3));
  const f = config.fetch ?? defaultFetch();
  const { signal } = req;

  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw new LlmError("aborted", `${label} request aborted`);
    let failure: Failure;
    try {
      const r = await send(f, url, init, { timeoutMs, signal, label });
      if (r.res.ok) return r;
      failure = statusFailure(r, url, label);
    } catch (e) {
      failure = { err: e, retry: e instanceof HttpError && (e.kind === "timeout" || e.kind === "network") };
    }
    if (!failure.retry || attempt + 1 >= attempts || signal?.aborted) throw toLlmError(failure.err, label, timeoutMs);
    try {
      await sleep(delayFor(failure.err, attempt, config), signal);
    } catch {
      throw new LlmError("aborted", `${label} request aborted`);
    }
  }
}

/** A non-2xx answer: the API's `{ error: { type, message } }`, Retry-After, and whether to retry. */
function statusFailure(r: SendResult, url: string, label: string): Failure {
  const status = r.res.status;
  const e = (r.json as { error?: { type?: unknown; message?: unknown } } | undefined)?.error;
  const type = typeof e?.type === "string" ? e.type : "";
  const said = typeof e?.message === "string" && e.message ? e.message : r.text.slice(0, 200) || r.res.statusText || `HTTP ${status}`;
  // retry-after-ms (the API's, finer) first, then retry-after.
  const msHeader = r.res.headers?.get?.("retry-after-ms");
  const ms = msHeader ? Number(msHeader) : NaN;
  const secs = retryAfterSeconds(r.res);
  const retryAfterMs = Number.isFinite(ms) && ms >= 0 ? ms : secs == null ? undefined : secs * 1000;
  const err = new HttpError(`${label} ${status}: ${type ? `${type}: ` : ""}${said}`, { status, body: r.text, url, retryAfterMs });
  const should = r.res.headers?.get?.("x-should-retry");
  const retry = should === "true" ? true : should === "false" ? false : status === 408 || status === 409 || status === 429 || status >= 500;
  return { err, retry };
}

/** The server's Retry-After for any status (529 included), capped; else http-kit's backoff with jitter. */
function delayFor(err: unknown, attempt: number, config: AnthropicConfig): number {
  if (err instanceof HttpError && err.retryAfterMs != null) return Math.min(Math.max(0, err.retryAfterMs), config.maxRetryAfterMs ?? 60_000);
  return retryDelay(err, attempt, { baseDelayMs: config.baseDelayMs, maxDelayMs: config.maxDelayMs, random: config.random });
}

function toLlmError(e: unknown, label: string, timeoutMs: number): LlmError {
  if (e instanceof LlmError) return e;
  if (e instanceof HttpError) {
    if (e.kind === "aborted") return new LlmError("aborted", `${label} request aborted`, { cause: e });
    if (e.kind === "timeout") return new LlmError("timeout", `${label} timed out after ${timeoutMs}ms`, { cause: e });
    if (e.kind === "network") return new LlmError("unreachable", `${label} unreachable: ${String(e.cause ?? e.message)}`, { cause: e });
    const body = typeof e.body === "string" ? e.body : JSON.stringify(e.body ?? "");
    return new LlmError("http", e.message, { status: e.status, body: body.slice(0, 2000), cause: e });
  }
  return new LlmError("unreachable", `${label} unreachable: ${String(e)}`, { cause: e });
}
