import { type BenhausDiscovery, defaultDiscoveryFile, readDiscovery } from "./discovery.js";
import { BenhausError, needsFrom } from "./errors.js";
import type {
  BenhausHealth,
  CalendarEvent,
  CalendarEventsInput,
  CalendarEventsResult,
  CreateEventInput,
  DeleteEventInput,
  DeleteEventResult,
  UpdateEventInput,
  CredentialEnvResult,
  CredentialDeleteResult,
  CredentialSummary,
  CredentialsList,
  CredentialValues,
  GoogleAccountsResult,
  MailAction,
  MailSearchResult,
  MailThreadDetail,
  ModifyMailResult,
  NotifyInput,
  SendMailInput,
  SendMailResult,
  SetCredentialInput, BenhausProfile,
  AddContactInput,
  Contact,
  ContactChanges,
  ContactFields,
  ContactLink,
  ContactMatch,
  ContactMatchInput,
  ContactsList,
  ContactsListInput,
  PluginInput } from "./types.js";

export interface BenhausClientOptions {
  /** Where Benhäus writes its address and token. Default ~/.benhaus/mcp.json. */
  discoveryFile?: string;
  /** A stand-in for reading the discovery file (tests, or an app that knows the address another way). */
  discover?: () => BenhausDiscovery | undefined;
  /** Default time limit per call, ms. Default 30 s. */
  timeoutMs?: number;
  /** A stand-in for global fetch. */
  fetch?: typeof fetch;
  /**
   * A token Benhäus gave this process when it started it, good for its own tool's credentials.env only. Default:
   * the BENHAUS_TOOL_TOKEN environment variable; false never uses one.
   */
  toolToken?: string | false;
}

export interface CallOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ToolCallResult {
  /** The text parts, joined. */
  text: string;
  isError: boolean;
  content: { type: string; text?: string; [k: string]: unknown }[];
}

export interface BenhausClient {
  /** The address and token in use (re-read from the file when a call finds Benhäus moved). */
  discovery(): BenhausDiscovery | undefined;
  /** GET /health. Undefined when Benhäus isn't answering. Never throws. */
  health(opts?: CallOptions): Promise<BenhausHealth | undefined>;
  /** Any Benhäus tool, raw. Throws only for transport problems, not for a tool's own error. */
  callTool(name: string, args?: Record<string, unknown>, opts?: CallOptions): Promise<ToolCallResult>;
  /** Any Benhäus tool, its text parsed as JSON (or the text itself when it isn't JSON). A tool error throws `tool`. */
  call<T = unknown>(name: string, args?: Record<string, unknown>, opts?: CallOptions): Promise<T>;

  google: {
    /** Settings › Accounts › Google. */
    accounts(o?: { refresh?: boolean }, opts?: CallOptions): Promise<GoogleAccountsResult>;
  };
  mail: {
    /** Gmail search syntax, newest threads first (limit up to 50). */
    search(o: { query: string; account?: string; limit?: number }, opts?: CallOptions): Promise<MailSearchResult>;
    /** Every message's headers and text. Reading doesn't mark it read. */
    thread(o: { account: string; threadId: string }, opts?: CallOptions): Promise<MailThreadDetail>;
    send(o: SendMailInput, opts?: CallOptions): Promise<SendMailResult>;
    modify(o: { account: string; threadIds: string[]; action: MailAction }, opts?: CallOptions): Promise<ModifyMailResult>;
  };
  calendar: {
    events(o?: CalendarEventsInput, opts?: CallOptions): Promise<CalendarEventsResult>;
    /** A new event (calendar_event action=create). Guests, if any, are invited. */
    create(o: CreateEventInput, opts?: CallOptions): Promise<CalendarEvent>;
    /** Changes only what's given (calendar_event action=update). */
    update(o: UpdateEventInput, opts?: CallOptions): Promise<CalendarEvent>;
    /** Deletes one occurrence (calendar_event action=delete). */
    delete(o: DeleteEventInput, opts?: CallOptions): Promise<DeleteEventResult>;
  };
  /** A notification in Benhäus's center (and on the desktop, per Ben's rules). */
  notify(o: NotifyInput, opts?: CallOptions): Promise<unknown>;

  /** Settings › People: who uses Ben's apps (requestPerson in people.ts says who a request is from). */
  people: {
    /** Everyone's name and picture. */
    profiles(opts?: CallOptions): Promise<BenhausProfile[]>;
    /** Whose phone-remote session this is (its bh_remote cookie), or null. */
    whois(session: string, opts?: CallOptions): Promise<(BenhausProfile & { tools?: string[] }) | null>;
    /** A person's own name or picture (null takes it away), set from an app on their behalf. */
    updateProfile(id: string, patch: { name?: string; avatar?: string | null }, opts?: CallOptions): Promise<BenhausProfile>;
  };

  /**
   * Contacts: the owner's people, kept once in Benhäus and linked from apps by their own ids (the contacts tool).
   * An app syncing its copy lists what it links (list({ app })) or follows changes(cursor), and keeps each field's rev.
   */
  contacts: {
    list(o?: ContactsListInput, opts?: CallOptions): Promise<ContactsList>;
    get(id: string, o?: { withPicture?: boolean }, opts?: CallOptions): Promise<Contact>;
    add(o: AddContactInput, opts?: CallOptions): Promise<Contact>;
    /** Only the fields given, each stamped one past the rev Benhäus had, so this edit wins there. */
    update(id: string, patch: ContactFields, opts?: CallOptions): Promise<Contact>;
    archive(id: string, opts?: CallOptions): Promise<Contact>;
    restore(id: string, opts?: CallOptions): Promise<Contact>;
    /** Folds `id` into `into` (its name kept as an alias, its links moved) and answers with `into`. */
    merge(o: { id: string; into: string }, opts?: CallOptions): Promise<Contact>;
    /** Links an app's own id to a contact, moving it off any other contact that had it. */
    link(id: string, link: ContactLink, opts?: CallOptions): Promise<Contact>;
    /** Drops an app's link wherever it is (the contact stays). Undefined when no contact had it. */
    unlink(link: ContactLink, opts?: CallOptions): Promise<Contact | undefined>;
    match(o: ContactMatchInput, opts?: CallOptions): Promise<ContactMatch>;
    /** Everyone changed since a cursor from the last call; none given, everyone. */
    changes(o?: { cursor?: string; withPicture?: boolean }, opts?: CallOptions): Promise<ContactChanges>;
    /** Hands Contacts the app's plug-in (@btkulka/contacts-plugin): the page it draws the app's data with. */
    plugin(o: PluginInput, opts?: CallOptions): Promise<{ app: string; slot: string; hash: string; changed: boolean }>;
    /**
     * Keeps the app's data on a contact (by its id, or the app's link). ifRev refuses it (a "tool" error naming the rev)
     * when the data there moved past that rev meanwhile: a view saved, so plan again.
     */
    appData(o: { id?: string; app: string; localId?: string; data: Record<string, unknown>; ifRev?: number }, opts?: CallOptions): Promise<Contact>;
  };

  /**
   * Settings › Credentials. get and env return values, over the endpoint's /credentials routes (never an MCP
   * tool); list and set go through list_credentials and set_credential and never return secret values.
   */
  credentials: {
    /** One credential's values, or undefined when Benhäus doesn't have it. `app` (your tool id) shows on its Read by line. */
    get(id: string, o?: { app?: string }, opts?: CallOptions): Promise<CredentialValues | undefined>;
    /** The variables Benhäus injects into `app` (a tool id) when it starts it. */
    env(o: { app: string }, opts?: CallOptions): Promise<CredentialEnvResult>;
    list(opts?: CallOptions): Promise<CredentialsList>;
    set(o: SetCredentialInput, opts?: CallOptions): Promise<CredentialSummary>;
    /** Deletes one credential (only when Ben asked: a button he pressed, a request he made). `deleted` false: there was none. */
    delete(id: string, opts?: CallOptions): Promise<CredentialDeleteResult>;
  };
}

const iso = (v?: Date | string) => (v instanceof Date ? v.toISOString() : v);

/** A contact as the contacts tool writes it: snake_case, with empty lists and false left out. */
type WireContact = Omit<Contact, "aliases" | "phones" | "emails" | "links" | "archived" | "mergedInto" | "source" | "revs" | "apps"> &
  Partial<Pick<Contact, "aliases" | "phones" | "emails" | "links" | "archived" | "source" | "revs" | "apps">> & { merged_into?: string };

const contactOf = ({ merged_into, ...w }: WireContact): Contact => ({
  ...w,
  aliases: w.aliases ?? [],
  phones: w.phones ?? [],
  emails: w.emails ?? [],
  archived: Boolean(w.archived),
  links: w.links ?? [],
  ...(merged_into ? { mergedInto: merged_into } : {}),
  source: w.source ?? [],
  revs: w.revs ?? {},
  apps: w.apps ?? {},
});

/** Drops undefined values so Benhäus's argument checks see only what was given. */
function clean(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

const contactArgs = (f: ContactFields) => clean({ name: f.name, aliases: f.aliases, color: f.color, phones: f.phones, emails: f.emails, birthday: f.birthday });

export function createBenhausClient(options: BenhausClientOptions = {}): BenhausClient {
  const file = options.discoveryFile ?? defaultDiscoveryFile();
  const discover = options.discover ?? (() => readDiscovery(file));
  const doFetch = options.fetch ?? globalThis.fetch;
  const defaultTimeout = options.timeoutMs ?? 30_000;
  let current: BenhausDiscovery | undefined;
  let nextId = 1;

  const locate = (fresh = false) => {
    if (fresh || !current) current = discover();
    return current;
  };

  async function request(d: BenhausDiscovery, name: string, args: Record<string, unknown>, opts: CallOptions): Promise<Response> {
    const signals = [AbortSignal.timeout(opts.timeoutMs ?? defaultTimeout)];
    if (opts.signal) signals.push(opts.signal);
    return doFetch(d.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${d.token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } }),
      signal: AbortSignal.any(signals),
    });
  }

  async function callTool(name: string, args: Record<string, unknown> = {}, opts: CallOptions = {}): Promise<ToolCallResult> {
    let res: Response | undefined;
    // Two tries: the second re-reads the discovery file, for a Benhäus that restarted on a new port or token.
    for (let attempt = 0; attempt < 2; attempt++) {
      const d = locate(attempt > 0);
      if (!d) throw new BenhausError("offline", `Benhäus isn't running (no ${file}).`, { tool: name });
      try {
        res = await request(d, name, args, opts);
      } catch (e) {
        if (opts.signal?.aborted) throw new BenhausError("aborted", `Benhäus call ${name} was cancelled.`, { tool: name, cause: e });
        if ((e as Error)?.name === "TimeoutError") throw new BenhausError("timeout", `Benhäus took too long to answer ${name}.`, { tool: name, cause: e });
        if (attempt === 0) continue;
        throw new BenhausError("offline", `Benhäus isn't answering at ${d.url}.`, { tool: name, cause: e });
      }
      if (res.status === 401 && attempt === 0) continue;
      break;
    }
    if (!res) throw new BenhausError("offline", "Benhäus isn't answering.", { tool: name });
    const raw = await res.text();
    if (res.status === 401) throw new BenhausError("unauthorized", "Benhäus refused the token.", { status: 401, tool: name });
    if (!res.ok) throw new BenhausError("http", `Benhäus answered ${res.status}: ${raw.slice(0, 300)}`, { status: res.status, tool: name });
    let body: { result?: { content?: ToolCallResult["content"]; isError?: boolean }; error?: { message?: string } };
    try {
      body = JSON.parse(sseData(raw));
    } catch {
      throw new BenhausError("protocol", `Benhäus answered ${name} with something that isn't JSON.`, { tool: name });
    }
    if (body.error) throw new BenhausError("protocol", body.error.message ?? `Benhäus rejected ${name}.`, { tool: name });
    const content = body.result?.content;
    if (!Array.isArray(content)) throw new BenhausError("protocol", `Benhäus answered ${name} without a tool result.`, { tool: name });
    const text = content
      .filter((c) => c.type === "text" && typeof c.text === "string")
      .map((c) => c.text as string)
      .join("\n");
    return { text, isError: Boolean(body.result?.isError), content };
  }

  async function call<T>(name: string, args: Record<string, unknown> = {}, opts: CallOptions = {}): Promise<T> {
    const r = await callTool(name, args, opts);
    if (r.isError) throw new BenhausError("tool", r.text || `${name} failed.`, { tool: name, needs: needsFrom(r.text) });
    try {
      return JSON.parse(r.text) as T;
    } catch {
      return r.text as T;
    }
  }

  const toolToken = (): string | undefined =>
    options.toolToken !== undefined ? options.toolToken || undefined : (typeof process !== "undefined" && process.env?.BENHAUS_TOOL_TOKEN) || undefined;

  /**
   * The tokens to try on a route, best first: for /credentials/env the one Benhäus started this process with
   * (its own tool's variables only), then the credentials token, then the MCP token, which a Benhäus from before
   * the credentials token takes there.
   */
  const routeTokens = (route: string, d: BenhausDiscovery): string[] =>
    [...new Set([route === "/credentials/env" ? toolToken() : undefined, d.credentialsToken, d.token])].filter((t): t is string => Boolean(t));

  /** POST JSON to one of the endpoint's own routes (beside /mcp), with the best token it takes. 404 is undefined. */
  async function post<T>(route: string, body: Record<string, unknown>, opts: CallOptions = {}): Promise<T | undefined> {
    let res: Response | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const d = locate(attempt > 0);
      if (!d) throw new BenhausError("offline", `Benhäus isn't running (no ${file}).`, { tool: route });
      let unanswered = false;
      const tokens = routeTokens(route, d);
      for (const [i, token] of tokens.entries()) {
        const signals = [AbortSignal.timeout(opts.timeoutMs ?? defaultTimeout)];
        if (opts.signal) signals.push(opts.signal);
        try {
          res = await doFetch(new URL(route, d.url), {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
            body: JSON.stringify(body),
            signal: AbortSignal.any(signals),
          });
        } catch (e) {
          if (opts.signal?.aborted) throw new BenhausError("aborted", `Benhäus call ${route} was cancelled.`, { tool: route, cause: e });
          if ((e as Error)?.name === "TimeoutError") throw new BenhausError("timeout", `Benhäus took too long to answer ${route}.`, { tool: route, cause: e });
          if (attempt === 0) {
            unanswered = true;
            break;
          }
          throw new BenhausError("offline", `Benhäus isn't answering at ${d.url}.`, { tool: route, cause: e });
        }
        // Refused (a stale or wrong token, a tool token for another tool): the next one, if there is one.
        if ((res.status !== 401 && res.status !== 403) || i === tokens.length - 1) break;
        await res.body?.cancel().catch(() => undefined);
      }
      if (unanswered) continue;
      if (res?.status === 401 && attempt === 0) continue;
      break;
    }
    if (!res) throw new BenhausError("offline", "Benhäus isn't answering.", { tool: route });
    const raw = await res.text();
    if (res.status === 401) throw new BenhausError("unauthorized", "Benhäus refused the token.", { status: 401, tool: route });
    // An older Benhäus without the route answers 404 "not found"; a missing credential is 404 "missing".
    if (res.status === 404) {
      if (/"missing"/.test(raw)) return undefined;
      throw new BenhausError("http", `This Benhäus has no ${route} (update it).`, { status: 404, tool: route });
    }
    if (!res.ok) throw new BenhausError("http", `Benhäus answered ${res.status}: ${raw.slice(0, 300)}`, { status: res.status, tool: route });
    try {
      return JSON.parse(raw) as T;
    } catch {
      throw new BenhausError("protocol", `Benhäus answered ${route} with something that isn't JSON.`, { tool: route });
    }
  }

  async function health(opts: CallOptions = {}): Promise<BenhausHealth | undefined> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const d = locate(attempt > 0);
      if (!d) return undefined;
      try {
        const res = await doFetch(new URL("/health", d.url), { signal: AbortSignal.timeout(opts.timeoutMs ?? 3000) });
        if (res.ok) return (await res.json()) as BenhausHealth;
      } catch {
        /* try the file again */
      }
    }
    return undefined;
  }

  return {
    discovery: () => locate(),
    health,
    callTool,
    call,
    google: {
      accounts: (o = {}, opts) => call<GoogleAccountsResult>("list_google_accounts", clean({ refresh: o.refresh }), opts),
    },
    mail: {
      search: (o, opts) => call<MailSearchResult>("search_mail", clean({ query: o.query, account: o.account, limit: o.limit }), opts),
      thread: (o, opts) => call<MailThreadDetail>("get_mail_thread", { account: o.account, thread_id: o.threadId }, opts),
      send: (o, opts) =>
        call<SendMailResult>(
          "send_mail",
          clean({
            account: o.account,
            to: o.to,
            cc: o.cc,
            bcc: o.bcc,
            subject: o.subject,
            body: o.body,
            reply_to_thread_id: o.replyToThreadId,
            reply_all: o.replyAll,
            draft: o.draft,
          }),
          opts,
        ),
      modify: (o, opts) => call<ModifyMailResult>("modify_mail", { account: o.account, thread_ids: o.threadIds, action: o.action }, opts),
    },
    calendar: {
      events: (o = {}, opts) =>
        call<CalendarEventsResult>(
          "list_events",
          clean({
            from: iso(o.from),
            to: iso(o.to),
            days: o.days,
            account: o.account,
            calendar_id: o.calendarId,
            query: o.query,
            include_hidden: o.includeHidden,
          }),
          opts,
        ),
      create: (o, opts) =>
        call<CalendarEvent>(
          "calendar_event",
          clean({
            action: "create",
            account: o.account,
            calendar_id: o.calendarId,
            title: o.title,
            text: o.text,
            start: iso(o.start),
            end: iso(o.end),
            all_day: o.allDay,
            location: o.location,
            description: o.description,
            attendees: o.attendees,
            meet: o.meet,
          }),
          opts,
        ),
      update: (o, opts) =>
        call<CalendarEvent>(
          "calendar_event",
          clean({
            action: "update",
            account: o.account,
            calendar_id: o.calendarId,
            event_id: o.eventId,
            title: o.title,
            start: iso(o.start),
            end: iso(o.end),
            all_day: o.allDay,
            location: o.location,
            description: o.description,
            attendees: o.attendees,
            notify: o.notify,
          }),
          opts,
        ),
      delete: (o, opts) =>
        call<DeleteEventResult>("calendar_event", clean({ action: "delete", account: o.account, calendar_id: o.calendarId, event_id: o.eventId, notify: o.notify }), opts),
    },
    notify: (o, opts) => call("post_notification", clean({ ...o }), opts),
    people: {
      profiles: async (opts) => (await call<{ people: BenhausProfile[] }>("people_profiles", {}, opts)).people,
      whois: async (session, opts) => (await call<{ person: (BenhausProfile & { tools?: string[] }) | null }>("phone_whois", { session }, opts)).person,
      updateProfile: (id, patch, opts) => call<BenhausProfile>("update_profile", { person: id, ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.avatar !== undefined ? { avatar: patch.avatar } : {}) }, opts),
    },
    contacts: {
      list: async (o = {}, opts) => {
        const r = await call<{ count: number; contacts: WireContact[] }>("contacts", clean({ action: "list", search: o.search, archived: o.archived, app: o.app, limit: o.limit }), opts);
        return { count: r.count, contacts: r.contacts.map(contactOf) };
      },
      get: async (id, o = {}, opts) => contactOf(await call<WireContact>("contacts", clean({ action: "get", id, with_picture: o.withPicture }), opts)),
      add: async (o, opts) => contactOf(await call<WireContact>("contacts", clean({ action: "add", ...contactArgs(o), name: o.name, source: o.source, app: o.app, local_id: o.localId }), opts)),
      update: async (id, patch, opts) => contactOf(await call<WireContact>("contacts", { action: "update", id, ...contactArgs(patch) }, opts)),
      archive: async (id, opts) => contactOf(await call<WireContact>("contacts", { action: "archive", id }, opts)),
      restore: async (id, opts) => contactOf(await call<WireContact>("contacts", { action: "restore", id }, opts)),
      merge: async (o, opts) => contactOf(await call<WireContact>("contacts", { action: "merge", id: o.id, into: o.into }, opts)),
      link: async (id, link, opts) => contactOf(await call<WireContact>("contacts", { action: "link", id, app: link.app, local_id: link.localId }, opts)),
      unlink: async (link, opts) => {
        const r = await call<WireContact | { unlinked: false }>("contacts", { action: "unlink", app: link.app, local_id: link.localId }, opts);
        return "id" in r ? contactOf(r) : undefined;
      },
      match: async (o, opts) => {
        const r = await call<{ how: ContactMatch["how"]; sure?: boolean; contacts: WireContact[] }>(
          "contacts",
          clean({ action: "match", name: o.name, aliases: o.aliases, phones: o.phones?.map((value) => ({ value })), emails: o.emails?.map((value) => ({ value })) }),
          opts,
        );
        return { how: r.how, sure: Boolean(r.sure), contacts: r.contacts.map(contactOf) };
      },
      changes: async (o = {}, opts) => {
        const r = await call<{ cursor: string; full: boolean; contacts: WireContact[] }>("contacts", clean({ action: "changes", cursor: o.cursor, with_picture: o.withPicture }), opts);
        return { cursor: r.cursor, full: r.full, contacts: r.contacts.map(contactOf) };
      },
      plugin: (o, opts) => call("contacts", { action: "plugin", app: o.app, slot: o.slot, title: o.title, html: o.html }, opts),
      appData: async (o, opts) =>
        contactOf(await call<WireContact>("contacts", clean({ action: "app_data", id: o.id, app: o.app, local_id: o.localId, data: o.data, if_rev: o.ifRev }), opts)),
    },
    credentials: {
      get: (id, o = {}, opts) => post<CredentialValues>("/credentials/read", clean({ id, app: o.app }), opts),
      env: async (o, opts) => (await post<CredentialEnvResult>("/credentials/env", { app: o.app }, opts)) ?? { env: {}, missing: [] },
      list: (opts) => call<CredentialsList>("list_credentials", {}, opts),
      set: (o, opts) => call<CredentialSummary>("set_credential", clean({ ...o }), opts),
      delete: (id, opts) => call<CredentialDeleteResult>("delete_credential", { id }, opts),
    },
  };
}

/** A Streamable HTTP answer is JSON, or (if the server ever streams) SSE frames: take the last data line. */
function sseData(raw: string): string {
  const t = raw.trim();
  if (t.startsWith("{")) return t;
  const lines = t.split(/\r?\n/).filter((l) => l.startsWith("data:"));
  return lines.length ? lines[lines.length - 1].slice(5).trim() : t;
}
