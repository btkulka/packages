// The shapes Benhäus's tools return (benhaus src/main/google.ts and mcp/tools.ts), in its own field names.

export type BenhausVertical = "haus" | "gt" | "fm" | "delphi" | "nhi" | "personal" | "pro" | "ai" | "games" | "utilities" | "adult" | "artifacts";

/* ---------------------------------------------------------------- google */

export interface GoogleCalendarEntry {
  id: string;
  name: string;
  color?: string;
  primary?: boolean;
  /** owner, writer, reader or freeBusyReader. */
  access?: string;
  show?: boolean;
}

export interface GoogleAccountEntry {
  email: string;
  name?: string;
  access: { calendar: boolean; mail: boolean };
  calendars: GoogleCalendarEntry[];
  /** Its inbox shows on Home's Mail panel. */
  mail?: boolean;
  needsSignIn?: boolean;
  addedAt?: string;
}

export interface GoogleAccountsResult {
  /** The OAuth client is set. */
  client: boolean;
  accounts: GoogleAccountEntry[];
  icals: { id: string; name: string; show: boolean }[];
  signingIn?: boolean;
}

/* ------------------------------------------------------------------ mail */

export interface MailThreadSummary {
  account: string;
  id: string;
  /** The last message's sender, as a name. */
  from: string;
  subject: string;
  snippet: string;
  /** The last message's time, ISO. */
  date: string;
  unread: boolean;
  messages: number;
  url: string;
}

export interface MailSearchResult {
  threads: MailThreadSummary[];
  errors: { account: string; error: string }[];
}

export interface MailMessage {
  id: string;
  /** Raw header: "Sam Lee" <sam@x.com>. */
  from: string;
  to: string;
  cc?: string;
  /** Raw Date header. */
  date: string;
  unread?: boolean;
  /** Plain text (the HTML part flattened when there is no text part), cut at 12,000 characters. */
  text: string;
  attachments?: { name: string; size?: number }[];
}

export interface MailThreadDetail {
  account: string;
  id: string;
  subject: string;
  url: string;
  labels: string[];
  messages: MailMessage[];
}

export interface SendMailInput {
  /** Which account sends it. Required when more than one is connected. */
  account?: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  /** A reply defaults to "Re: " the thread's subject. */
  subject?: string;
  /** Plain text. */
  body: string;
  /** Reply in this thread: to its last message from someone else (Reply-To first), with In-Reply-To and References. */
  replyToThreadId?: string;
  replyAll?: boolean;
  /** Save a draft instead of sending. */
  draft?: boolean;
}

export interface SendMailResult {
  sent?: boolean;
  drafted?: boolean;
  account: string;
  message_id?: string;
  draft_id?: string;
  thread_id: string;
  to: string;
  cc?: string;
  subject: string;
  url: string;
}

export type MailAction = "archive" | "inbox" | "read" | "unread" | "star" | "unstar" | "trash" | "untrash";

export interface ModifyMailResult {
  account: string;
  action: MailAction;
  done: string[];
  failed: { id: string; error: string }[];
}

/* -------------------------------------------------------------- calendar */

export interface CalendarEvent {
  id: string;
  /** "Busy" when the calendar is shared as free/busy only. */
  title: string;
  /** ISO instants; an all-day event starts at local midnight. */
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  account?: string;
  calendarId: string;
  calendar?: string;
  color?: string;
  url?: string;
  response?: "accepted" | "tentative" | "declined" | "needsAction";
  description?: string;
  meet?: string;
  organizer?: string;
  attendees?: { email: string; name?: string; response?: string; organizer?: boolean }[];
  recurring?: boolean;
}

export interface CalendarEventsInput {
  /** Start: a Date or an ISO date or time. Benhäus defaults to the start of today. */
  from?: Date | string;
  to?: Date | string;
  /** Days from `from` when `to` isn't given. */
  days?: number;
  account?: string;
  /** Any Google calendar id the account can read, even one not in its list (free/busy sharing is enough), or ical:<id>. */
  calendarId?: string;
  query?: string;
  /** Also calendars switched off for Home. */
  includeHidden?: boolean;
}

export interface CalendarEventsResult {
  from: string;
  to: string;
  events: CalendarEvent[];
  errors?: { calendar?: string; account?: string; error: string }[];
}

/** calendar_event action=create: a title and a start, or `text` for Google's quick add ("Lunch with Sam tomorrow 1pm"). */
export interface CreateEventInput {
  /** Required when more than one Google account is connected. */
  account?: string;
  /** Default the account's main calendar. */
  calendarId?: string;
  title?: string;
  /** Used when there's no title. */
  text?: string;
  /** A Date, an ISO time (one without an offset is Central), or a date for all day. */
  start?: Date | string;
  /** Default an hour after start, or the next day for all day. */
  end?: Date | string;
  allDay?: boolean;
  location?: string;
  description?: string;
  /** Guest emails; each gets Google's invitation. */
  attendees?: string[];
  /** Add a Google Meet link. */
  meet?: boolean;
}

/** calendar_event action=update: only what's given changes; a new start alone keeps the event's length. */
export interface UpdateEventInput {
  account: string;
  calendarId?: string;
  eventId: string;
  title?: string;
  start?: Date | string;
  end?: Date | string;
  allDay?: boolean;
  location?: string;
  description?: string;
  /** The whole list; new guests get Google's invitation. */
  attendees?: string[];
  /** Email the guests. Default: when there are any. */
  notify?: boolean;
}

/** calendar_event action=delete: one occurrence. */
export interface DeleteEventInput {
  account: string;
  calendarId?: string;
  eventId: string;
  /** Email the guests. Default true. */
  notify?: boolean;
}

export interface DeleteEventResult {
  deleted: string;
  account: string;
  calendar: string;
}

/* --------------------------------------------------------- notifications */

/** A person in Benhäus's Settings › People, as apps show them: Ben ("owner") or a guest, with their picture. Never a key. */
export interface BenhausProfile {
  id: string;
  name: string;
  role: "owner" | "guest";
  /** A data: URL (PNG, JPEG, WebP or GIF). */
  avatar?: string;
}

export interface NotifyInput {
  /** One line, in words Ben reads. */
  title: string;
  detail?: string;
  /** Default haus (Home). */
  vertical?: BenhausVertical;
  /** needs (waiting on Ben), failed (something broke) or info. */
  kind?: "needs" | "failed" | "info";
  /** What its button opens: "tool:<id>", "about:<id>", "vertical:<id>", "home", "services", a https:// link… */
  open?: string;
}

/* ---------------------------------------------------------------- health */

export interface BenhausHealth {
  ok: boolean;
  app?: string;
  version?: string;
  pid?: number;
}

/* ------------------------------------------------------- Settings › Credentials */

/** One credential's values, as an app reads them (credentials.get). */
export interface CredentialValues {
  id: string;
  fields: Record<string, string>;
  updatedAt: string;
}

/** The variables Benhäus injects into a tool (credentials.env): what its service would get at start. */
export interface CredentialEnvResult {
  env: Record<string, string>;
  /** References Benhäus couldn't fill, in words. */
  missing: string[];
}

/** One read of a credential: an app asking (app), Benhäus starting a tool (env), or Ben copying a field (copy). */
export interface CredentialRead {
  app: string;
  at: string;
  via: "app" | "env" | "copy";
}

/** A credential as list_credentials shows it: secret fields carry no value. */
export interface CredentialSummary {
  id: string;
  label?: string;
  service: string;
  /** The BPM package whose manifest describes it (resend-client). */
  adapter?: string;
  note?: string;
  owner?: string;
  /** set: it has a value (a secret's never shows). */
  fields: { name: string; label?: string; secret: boolean; env?: string; set: boolean; value?: string }[];
  /** Tool ids it's injected into; "*" for every tool. */
  inject: string[];
  createdAt: string;
  updatedAt: string;
  /** The latest read per app, newest first. */
  usedBy: CredentialRead[];
  /** Every read, newest first, the last 50. */
  readLog: CredentialRead[];
  references: { tool: string; env: string; field: string; ok: boolean }[];
  /** The last Test: never the response. */
  test?: { ok: boolean; status?: number; elapsedMs: number; at: string; error?: string; hint?: string };
}

/** What credentials action=delete answers: whether it was there, and the services' env lines that named it. */
export interface CredentialDeleteResult {
  deleted: boolean;
  references: { tool: string; env: string; field: string; ok: boolean }[];
}

export interface CredentialsList {
  encrypted: boolean;
  credentials: CredentialSummary[];
  hidden: number;
  missing: { tool: string; env: string; field: string; ok: boolean; credential: string }[];
  file?: string;
}

/** set_credential: never a secret value (it refuses one), so keys only go in through Settings › Credentials. */
export interface SetCredentialInput {
  id: string;
  label?: string;
  /** A BPM package id with a credential manifest; "" clears it. It brings its fields, with no values. */
  adapter?: string;
  service?: string;
  note?: string;
  owner?: string;
  /** Values for fields that aren't secret; "" declares a field with no value, null removes one. */
  fields?: Record<string, string | null>;
  secret?: Record<string, boolean>;
  env?: Record<string, string | null>;
  labels?: Record<string, string | null>;
  inject?: string[];
}
