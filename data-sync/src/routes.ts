import type { IncomingMessage, ServerResponse } from "node:http";
import type { SqliteHandle } from "@btkulka/sqlite-store";
import type { DataSync, SyncStatus } from "./sync.js";

// The two routes every synced app serves, and the Benhäus notice it posts when two machines both changed:
//
//   GET  /api/sync                              where this machine stands ({ enabled, ...status })
//   POST /api/sync/resolve { keep: "local" | "remote" }
//        "local" pushes this machine's data now; "remote" takes the other machine's at the next start
//        (answers restart: true, and the app restarts to finish it).
//
// Mounted on an @btkulka/app-server router (`syncRoutes(router, …)`), or answered before the app's own API
// (`syncHandler(…)`, resolving false for any other path). Neither imports app-server or benhaus-client: the
// router and the Benhäus client are the app's, handed in.

/** What syncRoutes needs of an app-server router: `add(method, path, handler)`, with the handler's return value sent as JSON. */
export interface RouterLike {
  add(method: string, path: string, handler: (ctx: { req: IncomingMessage; res: ServerResponse; body: <T = Record<string, unknown>>() => Promise<T> }) => unknown): void;
}

export interface SyncRoutesOptions<D extends SqliteHandle> {
  sync: DataSync<D>;
  /** The app's open database (or a getter, when it opens later). */
  db: D | (() => D);
  /** Whether this copy syncs (off for a scratch copy: the routes then say so). */
  enabled: boolean;
  /** The 409's message when sync is off. Default: "Sync is off for this server (its database or port is overridden)." */
  offMessage?: string;
  /** Default "/api/sync". */
  path?: string;
}

export interface ResolveAnswer {
  restart: boolean;
  status: SyncStatus;
}

const OFF = "Sync is off for this server (its database or port is overridden).";

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage, max = 100_000): Promise<Record<string, unknown> | null> {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > max) return null;
  }
  if (!text) return {};
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function core<D extends SqliteHandle>(o: SyncRoutesOptions<D>) {
  const db = (): D => (typeof o.db === "function" ? (o.db as () => D)() : o.db);
  const status = () => ({ enabled: o.enabled, ...(o.enabled ? o.sync.status(db()) : {}) });
  /** [status, body] for a resolve with this `keep`. */
  const resolve = (keep: unknown): [number, unknown] => {
    if (!o.enabled) return [409, { error: o.offMessage ?? OFF }];
    if (keep !== "local" && keep !== "remote") return [400, { error: 'keep must be "local" or "remote".' }];
    const r = o.sync.resolve(keep, db());
    return [200, { restart: r.action === "restart", status: r.status } satisfies ResolveAnswer];
  };
  return { status, resolve };
}

/** Adds GET /api/sync and POST /api/sync/resolve to an app-server router. */
export function syncRoutes<D extends SqliteHandle>(router: RouterLike, options: SyncRoutesOptions<D>): void {
  const base = options.path ?? "/api/sync";
  const c = core(options);
  router.add("GET", base, () => c.status());
  router.add("POST", `${base}/resolve`, async ({ res, body }) => {
    const b = await body<{ keep?: unknown }>();
    const [status, out] = c.resolve(b.keep);
    if (status === 200) return out;
    send(res, status, out);
    return undefined;
  });
}

/** The same two routes as a handler: answers them and resolves true, or resolves false for any other request. */
export function syncHandler<D extends SqliteHandle>(options: SyncRoutesOptions<D>): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  const base = options.path ?? "/api/sync";
  const c = core(options);
  return async (req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === base && req.method === "GET") {
      send(res, 200, c.status());
      return true;
    }
    if (path === `${base}/resolve` && req.method === "POST") {
      const b = await readJson(req);
      if (!b) send(res, 400, { error: "The request body isn't JSON." });
      else send(res, ...c.resolve(b.keep));
      return true;
    }
    return false;
  };
}

/** Benhäus's notify, as benhaus-client's `createBenhausClient().notify` has it. */
export interface BenhausNotifier {
  notify(input: { title: string; detail?: string; vertical?: string; kind?: "needs" | "failed" | "info"; open?: string }): Promise<unknown>;
}

export interface ConflictNoticeOptions {
  /** The app's client for Benhäus (benhaus-client), or anything with its notify. */
  benhaus: BenhausNotifier;
  /** Shown to Ben: "Gourmet Guru". */
  name: string;
  /** The tool id the notice opens: "fridge-planner". */
  app: string;
  /** What's kept: "choose whose kitchen to keep". Default "data". */
  noun?: string;
  /** Benhäus vertical. Default "personal". */
  vertical?: string;
  /** Where a failed notice is reported. Default console.warn. */
  warn?: (line: string) => void;
}

/**
 * createDataSync's `notify` as a Benhäus notice that needs Ben: "<name>: choose whose <noun> to keep", the sync's
 * message as its detail, and a button that opens the app. A notice that can't be posted is logged, never thrown.
 */
export function benhausConflictNotice(o: ConflictNoticeOptions): (message: string) => void {
  const warn = o.warn ?? ((line: string) => console.warn(line));
  return (message) => {
    o.benhaus
      .notify({ title: `${o.name}: choose whose ${o.noun ?? "data"} to keep`, detail: message, vertical: o.vertical ?? "personal", kind: "needs", open: `tool:${o.app}` })
      .catch((e: unknown) => warn(`couldn't tell Benhäus about the sync conflict: ${e instanceof Error ? e.message : String(e)}`));
  };
}
