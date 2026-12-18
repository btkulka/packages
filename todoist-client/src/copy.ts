// A copy of a Todoist account kept in memory by its sync token: the first sync ("*") takes everything; each after it
// sends the token it got last and gets only what changed, tasks done, deleted or archived leaving the copy. Todoist
// sends everything again (full_sync) when a token is too old. Syncs on one copy go one at a time, so their answers
// apply in order. Nothing here is saved anywhere: the app keeps the copy as long as it likes.

import { DEFAULT_RESOURCES, type SyncOptions, type SyncResult, type TodoistClient } from "./client.js";
import type { TodoistCommand, TodoistLabel, TodoistProject, TodoistResource, TodoistSection, TodoistSyncReply, TodoistTask } from "./types.js";

export interface TodoistCopy {
  /** The token for what's changed since; "*" before the first sync. */
  syncToken: string;
  /** Open tasks by id. */
  readonly items: Map<string, TodoistTask>;
  readonly projects: Map<string, TodoistProject>;
  readonly sections: Map<string, TodoistSection>;
  readonly labels: Map<string, TodoistLabel>;
  /** What each sync reads. */
  readonly resourceTypes: readonly TodoistResource[];
  /** Puts one answer in: a full sync replaces what it carries; a delta adds and changes, and drops what's done, deleted or archived. */
  apply(reply: TodoistSyncReply): void;
  /** Back to empty, so the next sync takes everything. */
  reset(): void;
  /** Runs `fn` after every sync already queued on this copy (and any `inTurn` work), never alongside. */
  inTurn<T>(fn: () => Promise<T>): Promise<T>;
}

/** An empty copy. `resourceTypes` defaults to items, projects, sections and labels. */
export function createTodoistCopy(resourceTypes: readonly TodoistResource[] = DEFAULT_RESOURCES): TodoistCopy {
  let queue: Promise<unknown> = Promise.resolve();
  const copy: TodoistCopy = {
    syncToken: "*",
    items: new Map(),
    projects: new Map(),
    sections: new Map(),
    labels: new Map(),
    resourceTypes,
    apply(r) {
      const take = <T extends { id: string }>(map: Map<string, T>, list: T[] | undefined, gone: (x: T) => boolean) => {
        if (!list) return;
        if (r.full_sync) map.clear();
        for (const x of list) {
          if (gone(x)) map.delete(x.id);
          else map.set(x.id, x);
        }
      };
      take(copy.items, r.items, (t) => Boolean(t.checked || t.is_deleted));
      take(copy.projects, r.projects, (p) => Boolean(p.is_archived || p.is_deleted));
      take(copy.sections, r.sections, (x) => Boolean(x.is_archived || x.is_deleted));
      take(copy.labels, r.labels, (l) => Boolean(l.is_deleted));
      if (r.sync_token) copy.syncToken = r.sync_token;
    },
    reset() {
      copy.syncToken = "*";
      copy.items.clear();
      copy.projects.clear();
      copy.sections.clear();
      copy.labels.clear();
    },
    inTurn<T>(fn: () => Promise<T>): Promise<T> {
      const p = queue.then(fn, fn);
      queue = p.catch(() => undefined);
      return p;
    },
  };
  return copy;
}

export interface SyncCopyOptions extends Pick<SyncOptions, "signal"> {
  commands?: readonly TodoistCommand[];
  /**
   * Runs after the answer is in the copy, only when every command went through, before the next sync on the copy
   * starts. For changes the answer may not carry itself (dropTask after a close or a delete).
   */
  after?: (copy: TodoistCopy, result: SyncResult) => void;
}

/** One sync for the copy, in turn: any commands, then what's changed since its token, applied. A refusal is in `refused`. */
export function syncCopy(client: TodoistClient, copy: TodoistCopy, options: SyncCopyOptions = {}): Promise<SyncResult> {
  return copy.inTurn(async () => {
    const r = await client.sync({ syncToken: copy.syncToken, resourceTypes: copy.resourceTypes, commands: options.commands, signal: options.signal });
    copy.apply(r.reply);
    if (!r.refused) options.after?.(copy, r);
    return r;
  });
}

/** Takes a closed or deleted task and its subtasks out of the copy, unless the answer carried the task itself. */
export function dropTask(copy: TodoistCopy, reply: TodoistSyncReply, id: string): void {
  if (reply.items?.some((x) => x.id === id)) return;
  const gone = (x: string) => {
    for (const t of [...copy.items.values()]) if (t.parent_id === x) gone(t.id);
    copy.items.delete(x);
  };
  gone(id);
}

/** A task and every task under it, each after the one it's under, siblings in Todoist's order. Empty when it isn't there. */
export function taskFamily(items: Map<string, TodoistTask> | Iterable<TodoistTask>, id: string): TodoistTask[] {
  const all = items instanceof Map ? [...items.values()] : [...items];
  const root = all.find((t) => t.id === id);
  if (!root) return [];
  const out = [root];
  for (let i = 0; i < out.length; i++) out.push(...all.filter((t) => t.parent_id === out[i]!.id).sort((a, b) => (a.child_order ?? 0) - (b.child_order ?? 0)));
  return out;
}

const byKey = (a?: string | null, b?: string | null) => ((a ?? "") < (b ?? "") ? -1 : (a ?? "") > (b ?? "") ? 1 : 0);
/** Todoist's own order of projects: child_order, then order_key. */
export const projectOrder = (a: TodoistProject, b: TodoistProject): number => (a.child_order ?? 0) - (b.child_order ?? 0) || byKey(a.order_key, b.order_key);
/** Todoist's own order of sections: section_order, then order_key. */
export const sectionOrder = (a: TodoistSection, b: TodoistSection): number => (a.section_order ?? 0) - (b.section_order ?? 0) || byKey(a.order_key, b.order_key);
