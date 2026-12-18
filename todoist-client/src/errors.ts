// TodoistError: every failed call, with Todoist's own reason (`error`, `error_tag`, the explanation), and the auth
// and refused-command kinds an app tells apart.

import { HttpError, retryAfterSeconds, type HttpErrorInit, type SendResult } from "@btkulka/http-kit";
import type { TodoistCommand, TodoistCommandFailure } from "./types.js";

export interface TodoistErrorInit extends HttpErrorInit {
  /** What Todoist said (`error`, or a refused command's explanation). */
  why?: string;
  /** Todoist's tag: ITEM_NOT_FOUND, INVALID_ARGUMENT_VALUE, AUTH_INVALID_TOKEN… */
  errorTag?: string;
  /** Todoist's numeric error code. */
  errorCode?: number;
  /** Todoist's `error_extra`. */
  errorExtra?: Record<string, unknown>;
}

/** Any failed Todoist call. `status` is the HTTP status, 0 when no answer came (a timeout, a dropped connection, an abort, no token). */
export class TodoistError extends HttpError {
  /** What Todoist said, when it said ("Invalid date format"). Benhäus's todoist.ts read the same `why`. */
  readonly why: string | undefined;
  readonly errorTag: string | undefined;
  readonly errorCode: number | undefined;
  readonly errorExtra: Record<string, unknown> | undefined;
  constructor(message: string, init: TodoistErrorInit = {}) {
    super(message, init);
    this.name = "TodoistError";
    this.why = init.why;
    this.errorTag = init.errorTag;
    this.errorCode = init.errorCode;
    this.errorExtra = init.errorExtra;
  }
}

/** No token, or Todoist refused it (401, 403): sign in again. */
export class TodoistAuthError extends TodoistError {
  constructor(message: string, init: TodoistErrorInit = {}) {
    super(message, init);
    this.name = "TodoistAuthError";
  }
}

/**
 * A Sync API command Todoist turned down while the request itself went through. `status` is 404 for a task,
 * project or section that isn't there (ITEM_NOT_FOUND and the like), else Todoist's http_code, else 400.
 */
export class TodoistCommandError extends TodoistError {
  readonly command: TodoistCommand;
  constructor(message: string, command: TodoistCommand, init: TodoistErrorInit = {}) {
    super(message, init);
    this.name = "TodoistCommandError";
    this.command = command;
  }
}

/** True for a TodoistError, and with the HTTP status when one is given: `isTodoistError(err, 404)`. */
export function isTodoistError(err: unknown, status?: number): err is TodoistError {
  return err instanceof TodoistError && (status === undefined || err.status === status);
}

type ErrorBody = { error?: unknown; error_tag?: unknown; error_code?: unknown; error_extra?: unknown };

/** Todoist's error body is `{ error, error_code, error_tag, error_extra, http_code }`; some answers are plain text. */
export function todoistError(r: SendResult, url: string, label: string): TodoistError {
  const body = r.json && typeof r.json === "object" ? (r.json as ErrorBody) : undefined;
  const status = r.res.status;
  const why = typeof body?.error === "string" && body.error ? body.error : r.text.trim().slice(0, 200) || undefined;
  const after = retryAfterSeconds(r.res);
  const init: TodoistErrorInit = {
    status,
    why,
    errorTag: typeof body?.error_tag === "string" ? body.error_tag : undefined,
    errorCode: typeof body?.error_code === "number" ? body.error_code : undefined,
    errorExtra: body?.error_extra && typeof body.error_extra === "object" ? (body.error_extra as Record<string, unknown>) : undefined,
    body: r.json ?? r.text,
    url,
    retryAfterMs: after == null ? undefined : after * 1000,
  };
  const message = `${label} failed (${status}): ${why ?? r.res.statusText ?? `HTTP ${status}`}`;
  return status === 401 || status === 403 ? new TodoistAuthError(message, init) : new TodoistError(message, init);
}

const NOT_FOUND = /NOT_FOUND$/;

/** A refused command as an error: Todoist's explanation (else its `error`), 404 when what it names isn't there. */
export function commandError(command: TodoistCommand, f: TodoistCommandFailure): TodoistCommandError {
  const why = f.error_extra?.explanation ?? f.error;
  const gone = (f.error_tag !== undefined && NOT_FOUND.test(f.error_tag)) || f.http_code === 404;
  return new TodoistCommandError(`Todoist turned down ${command.type}: ${why ?? "no reason given"}`, command, {
    status: gone ? 404 : (f.http_code ?? 400),
    why,
    errorTag: f.error_tag,
    errorCode: f.error_code,
    errorExtra: f.error_extra,
    body: f,
  });
}

/** A failure that got no answer (http-kit's timeout, network or aborted) as a TodoistError of the same kind. */
export function wrap(err: unknown): TodoistError {
  if (err instanceof TodoistError) return err;
  if (err instanceof HttpError) return new TodoistError(err.message, { kind: err.kind, status: err.status, url: err.url, body: err.body, cause: err });
  return new TodoistError(err instanceof Error ? err.message : String(err), { kind: "network", cause: err });
}
