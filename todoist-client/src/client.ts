// Todoist's API v1 as Ben's apps call it: a personal API token in, and the Sync endpoint (a sync token, commands
// with uuids and temp ids), Quick Add, the productivity stats, comments, and any other call. Stateless: the sync
// token and any copy of the data are the caller's (copy.ts keeps one). Built on @btkulka/http-kit: a per-attempt
// timeout, the caller's AbortSignal, a 429 waiting out Retry-After, a 5xx or a dropped connection backing off.
// Quick Add isn't retried (it isn't idempotent); a sync is, because Todoist drops a command whose uuid it has seen.

import { defaultFetch, formEncode, retry, send, withQuery, type FetchLike, type FormFields, type SendResult } from "@btkulka/http-kit";
import { commandError, TodoistAuthError, TodoistError, todoistError, wrap, type TodoistCommandError } from "./errors.js";
import type { TodoistCommand, TodoistComment, TodoistResource, TodoistStatsReply, TodoistSyncReply, TodoistTask, TodoistUser } from "./types.js";

export const TODOIST_API_URL = "https://api.todoist.com/api/v1";

/** What a sync reads by default: the open tasks and where they live. */
export const DEFAULT_RESOURCES: readonly TodoistResource[] = ["items", "projects", "sections", "labels"];

export interface TodoistClientOptions {
  /** A personal API token (Todoist › Settings › Integrations › Developer). Empty: every call throws TodoistAuthError without a request. */
  token: string | null | undefined;
  /** Defaults to the global fetch. `(url, init) => Promise<{ ok, status, headers?, text() }>` is enough. */
  fetch?: FetchLike;
  /** Default https://api.todoist.com/api/v1. */
  baseUrl?: string;
  /** Per attempt. Default 20 000 for a sync, 10 000 for the rest. */
  timeoutMs?: number;
  /** Attempts in all for a 429, a 5xx, a timeout or a dropped connection. Default 3. Quick Add is tried once. */
  attempts?: number;
  /** The first backoff wait, doubled each retry. Default 1 000. */
  baseDelayMs?: number;
  /** Makes each command's uuid (and nothing else). Default crypto.randomUUID. */
  uuid?: () => string;
}

export interface CallOptions {
  signal?: AbortSignal;
}

export interface SyncOptions extends CallOptions {
  /** The token from the last sync, or "*" (the default) for everything. */
  syncToken?: string;
  /** Default items, projects, sections and labels. [] sends only the commands. */
  resourceTypes?: readonly TodoistResource[];
  /** Run first, in order, in the same request; the answer carries what they changed. */
  commands?: readonly TodoistCommand[];
}

/** How one command went. */
export interface CommandResult {
  command: TodoistCommand & { uuid: string };
  ok: boolean;
  /** Why Todoist turned it down. */
  error?: TodoistCommandError;
  /** The id Todoist gave what it added, when it had a temp_id. */
  id?: string;
}

export interface SyncResult {
  /** Todoist's answer as it came. */
  reply: TodoistSyncReply;
  /** The token for the next sync (the one sent, when Todoist sent none). */
  syncToken: string;
  /** Todoist sent everything (the first sync, or the token was too old): replace, don't merge. */
  fullSync: boolean;
  /** Each command, in the order sent. */
  results: CommandResult[];
  /** The first command Todoist turned down; what did change is in the reply all the same. */
  refused?: TodoistCommandError;
  /** temp_id → the id Todoist gave it. */
  tempIdMapping: Record<string, string>;
}

export interface QuickAddOptions extends CallOptions {
  /** A comment added with it. */
  note?: string;
  /** A reminder, in Todoist's words ("tomorrow 9am"). */
  reminder?: string;
  /** Todoist's default reminder when the task has a time. */
  autoReminder?: boolean;
  /** Ask for the task's project, section and labels by name in the answer. */
  meta?: boolean;
}

export interface CommentsOptions extends CallOptions {
  /** A task's comments, or a project's (`projectId`). */
  projectId?: string;
  /** Leave out deleted ones. Default true. */
  skipDeleted?: boolean;
}

export interface RequestOptions extends CallOptions {
  query?: FormFields;
}

export interface TodoistClient {
  /** POST /sync: commands, then what changed since `syncToken`. A refused command is in `refused`, not thrown. */
  sync(options?: SyncOptions): Promise<SyncResult>;
  /** Commands alone (no resources read). Throws the first refusal (a TodoistCommandError) unless `throwOnRefusal: false`. */
  commands(commands: readonly TodoistCommand[], options?: CallOptions & { throwOnRefusal?: boolean }): Promise<SyncResult>;
  /** POST /tasks/quick: a task from Todoist's own Quick Add words ("Call mum tomorrow 5pm #Home @phone p1"). */
  quickAdd(text: string, options?: QuickAddOptions): Promise<TodoistTask>;
  /** GET /tasks/completed/stats: done per day and week, the goals, the streak, karma. */
  productivityStats(options?: CallOptions): Promise<TodoistStatsReply>;
  /** GET /comments: every page of a task's comments (or a project's). */
  comments(taskId: string | undefined, options?: CommentsOptions): Promise<TodoistComment[]>;
  /** GET /user: who the token is, with the time zone and the Inbox's id. */
  user(options?: CallOptions): Promise<TodoistUser>;
  /** Any other call: `request("GET", "/tasks", undefined, { query: { project_id } })`. `path` is under baseUrl. */
  request<T = unknown>(method: string, path: string, body?: unknown, options?: RequestOptions): Promise<T>;
}

const randomUuid = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (!c?.randomUUID) throw new TodoistError("No crypto.randomUUID in this runtime: pass `uuid` in the options.");
  return c.randomUUID();
};

export function createTodoistClient(options: TodoistClientOptions): TodoistClient {
  const token = (options.token ?? "").trim();
  const fetchImpl = options.fetch ?? defaultFetch();
  const baseUrl = (options.baseUrl ?? TODOIST_API_URL).replace(/\/+$/, "");
  const attempts = Math.max(1, Math.floor(options.attempts ?? 3));
  const baseDelayMs = options.baseDelayMs ?? 1_000;
  const uuid = options.uuid ?? randomUuid;

  const urlFor = (path: string): string => {
    if (path.startsWith(`${baseUrl}/`)) return path;
    if (/^[a-z][a-z0-9+.-]*:/i.test(path)) throw new TodoistError(`Not calling ${path}: it isn't under ${baseUrl}, and the token only goes there.`);
    return `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;
  };

  interface CallInit extends CallOptions {
    query?: FormFields;
    json?: unknown;
    form?: FormFields;
    timeoutMs?: number;
    once?: boolean;
  }

  async function call(method: string, path: string, init: CallInit = {}): Promise<SendResult> {
    if (!token) throw new TodoistAuthError("No Todoist token: pass the API token as `token`.");
    const base = urlFor(path);
    const url = withQuery(base, init.query);
    const label = `Todoist ${method} ${base.slice(baseUrl.length).split("?")[0]}`;
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    let body: string | undefined;
    if (init.form) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      body = formEncode(init.form);
    } else if (init.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.json);
    }
    const { signal } = init;
    const timeoutMs = init.timeoutMs ?? options.timeoutMs ?? 10_000;
    try {
      return await retry(
        async () => {
          const r = await send(fetchImpl, url, { method, headers, body }, { timeoutMs, signal, label });
          if (r.res.ok) return r;
          throw todoistError(r, url, label);
        },
        { attempts: init.once ? 1 : attempts, baseDelayMs, signal },
      );
    } catch (err) {
      throw wrap(err);
    }
  }

  const sync = async (o: SyncOptions = {}): Promise<SyncResult> => {
    const sent = (o.commands ?? []).map((c) => ({ ...c, uuid: c.uuid ?? uuid() }));
    const resources = o.resourceTypes ?? DEFAULT_RESOURCES;
    const syncToken = o.syncToken ?? "*";
    const form: FormFields = { sync_token: syncToken };
    if (resources.length) form.resource_types = JSON.stringify(resources);
    if (sent.length) form.commands = JSON.stringify(sent);
    const r = await call("POST", "/sync", { form, signal: o.signal, timeoutMs: options.timeoutMs ?? 20_000 });
    const reply = (r.json && typeof r.json === "object" ? r.json : {}) as TodoistSyncReply;
    const tempIdMapping = reply.temp_id_mapping ?? {};
    const results: CommandResult[] = sent.map((command) => {
      const status = reply.sync_status?.[command.uuid];
      const id = command.temp_id ? tempIdMapping[command.temp_id] : undefined;
      // No status for a command: Todoist had seen its uuid before (a retry), so it went through then.
      if (status === undefined || status === "ok") return { command, ok: true, ...(id ? { id } : {}) };
      return { command, ok: false, error: commandError(command, status) };
    });
    return {
      reply,
      syncToken: reply.sync_token ?? syncToken,
      fullSync: reply.full_sync === true,
      results,
      refused: results.find((x) => !x.ok)?.error,
      tempIdMapping,
    };
  };

  return {
    sync,
    commands: async (commands, o = {}) => {
      const r = await sync({ commands, resourceTypes: [], signal: o.signal });
      if (r.refused && o.throwOnRefusal !== false) throw r.refused;
      return r;
    },
    quickAdd: async (text, o = {}) => {
      const words = text.replace(/\s+/g, " ").trim();
      if (!words) throw new TodoistError("A quick add needs words: what the task is.");
      const json: Record<string, unknown> = { text: words };
      if (o.note) json.note = o.note;
      if (o.reminder) json.reminder = o.reminder;
      if (o.autoReminder !== undefined) json.auto_reminder = o.autoReminder;
      if (o.meta) json.meta = true;
      const r = await call("POST", "/tasks/quick", { json, signal: o.signal, timeoutMs: options.timeoutMs ?? 20_000, once: true });
      return r.json as TodoistTask;
    },
    productivityStats: async (o = {}) => (await call("GET", "/tasks/completed/stats", { signal: o.signal })).json as TodoistStatsReply,
    comments: async (taskId, o = {}) => {
      if (!taskId && !o.projectId) throw new TodoistError("Comments need a task id or a projectId.");
      const out: TodoistComment[] = [];
      for (let cursor: string | null | undefined; ; ) {
        const r = await call("GET", "/comments", {
          signal: o.signal,
          query: { task_id: taskId || undefined, project_id: taskId ? undefined : o.projectId, limit: 200, cursor: cursor || undefined },
        });
        const page = (r.json ?? {}) as { results?: TodoistComment[]; next_cursor?: string | null };
        out.push(...(page.results ?? []).filter((c) => o.skipDeleted === false || !c.is_deleted));
        cursor = page.next_cursor;
        if (!cursor) return out;
      }
    },
    user: async (o = {}) => (await call("GET", "/user", { signal: o.signal })).json as TodoistUser,
    request: async <T = unknown>(method: string, path: string, body?: unknown, o: RequestOptions = {}) => {
      const m = method.toUpperCase();
      const r = await call(m, path, { json: body, query: o.query, signal: o.signal, once: m === "POST" });
      return r.json as T;
    },
  };
}
