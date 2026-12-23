import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";

// A Chrome DevTools endpoint served from pages the host owns: what an Electron app does to let scripts drive
// its own browser panes as if they were Chrome's tabs (Benhäus's "Claude's browser", on 9333). Scripts that
// speak the protocol (connectCdp here, Playwright's connectOverCDP, nhi-dash's sync) see the pages the host
// lists and nothing else: never the app's own windows or its secrets. Each page is driven through a debugger
// the host hands in (Electron's webContents.debugger, the same protocol), so a page command goes straight
// through; what a browser answers for itself (its targets, opening and closing tabs, its cookies) is answered
// here from the host's pages. Nothing here imports Electron.
//
// It listens on 127.0.0.1 only, answers only a Host that is this machine, and refuses what a web page sends:
// a WebSocket that carries an Origin, as Chrome does without --remote-allow-origins, and any request a browser
// marks as another site's or another origin's. A page opens only for a PUT to /json/new, as Chrome has asked
// since 111, so no site's plain GET (an image, a link) can open one in a signed-in profile.

/** Electron's webContents.debugger, as much of it as this uses (a fake in the tests). */
export interface CdpDebugger {
  isAttached(): boolean;
  attach(protocolVersion?: string): void;
  detach(): void;
  sendCommand(method: string, params?: object, sessionId?: string): Promise<unknown>;
  on(event: "message", fn: (e: unknown, method: string, params: unknown, sessionId?: string) => void): unknown;
  on(event: "detach", fn: (e: unknown, reason: string) => void): unknown;
  removeListener(event: "message", fn: (e: unknown, method: string, params: unknown, sessionId?: string) => void): unknown;
  removeListener(event: "detach", fn: (e: unknown, reason: string) => void): unknown;
}

export interface CdpPage {
  id: string;
  url: string;
  title: string;
  debugger: CdpDebugger;
}

/** A cookie as Storage.getCookies answers it. */
export interface CdpCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  size: number;
  httpOnly: boolean;
  secure: boolean;
  session: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

/** The host's pages (an Electron app's browser panes), as the endpoint sees them. */
export interface CdpPages {
  list(): CdpPage[];
  get(id: string): CdpPage | undefined;
  /** Open a browser pane on the address and answer its id once its page exists. */
  create(url: string, o: { background?: boolean; newWindow?: boolean }): Promise<string>;
  /** Bring its pane (or window) forward. */
  activate(id: string): void;
  /** Close its pane or window; false when there is none. */
  close(id: string): boolean;
  cookies(): Promise<CdpCookie[]>;
  /** A picture of the page as base64, without Chromium's compositor (webContents.capturePage), for a pane that isn't painting. */
  capture?(id: string, o: { format?: string; quality?: number }): Promise<string | undefined>;
  /** A page came (attached), changed (address, title) or went. Returns the unsubscribe. */
  onChange(fn: (kind: "created" | "changed" | "destroyed", page: CdpPage) => void): () => void;
  /** "Chrome/142.0.0.0", the way /json/version names a browser. */
  product: string;
  userAgent: string;
}

export interface CdpServer {
  port: number;
  /** ws://127.0.0.1:<port>/devtools/browser/<id>, what /json/version hands out. */
  browserUrl: string;
  /** DevTools connections open now. */
  clients(): number;
  /** Sessions driving one page now. */
  driving(id: string): number;
  close(): Promise<void>;
}

type Msg = { id?: number; method?: string; params?: Record<string, unknown>; sessionId?: string };
type Json = Record<string, unknown>;

const sessionId = () => randomBytes(16).toString("hex").toUpperCase();
const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const LOCAL_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

/**
 * A request a web page made, as the browser marks it: Sec-Fetch-Site says it came from another site or another
 * origin, or Origin names one that isn't this machine ("null" included). A script (Node's fetch, Playwright,
 * curl) sends neither. The WebSocket asks this too, and refuses any Origin at all on top.
 */
function fromWebPage(req: IncomingMessage): boolean {
  const site = req.headers["sec-fetch-site"];
  if (site && site !== "none" && site !== "same-origin") return true;
  const origin = req.headers.origin;
  return origin !== undefined && !LOCAL_ORIGIN.test(origin);
}

const targetInfo = (p: CdpPage, attached: boolean, context: string) => ({
  targetId: p.id,
  type: "page",
  title: p.title,
  url: p.url,
  attached,
  canAccessOpener: false,
  browserContextId: context,
});

/** One client's hold on a page: a flat session (its sessionId), or a page connection's own. */
interface Session {
  id: string;
  pageId: string;
  client: Client;
}

/**
 * One debugger per page, shared by every session on it. The first session
 * attaches it and the last one leaves detaches it; its events go to every
 * session on the page, a child target's (an iframe's, a worker's) to the
 * sessions that were told it attached.
 */
class Hub {
  readonly users = new Set<Session>();
  /** Child targets' sessions (Chromium's own ids), and who heard of each. */
  readonly children = new Map<string, Set<Session>>();
  private mine = false;
  private readonly onMessage = (_e: unknown, method: string, params: unknown, child?: string) => this.event(method, params as Json, child);
  private readonly onDetach = () => this.gone();

  constructor(
    readonly page: CdpPage,
    private readonly drop: (h: Hub) => void,
    private readonly changed: () => void = () => undefined,
  ) {
    const d = page.debugger;
    if (!d.isAttached()) {
      d.attach("1.3");
      this.mine = true;
    }
    d.on("message", this.onMessage);
    d.on("detach", this.onDetach);
  }

  private event(method: string, params: Json, child?: string) {
    if (method === "Target.attachedToTarget" && typeof params.sessionId === "string") this.children.set(params.sessionId, new Set(this.users));
    if (method === "Target.detachedFromTarget" && typeof params.sessionId === "string") this.children.delete(params.sessionId);
    if (child) {
      for (const s of this.children.get(child) ?? []) s.client.send({ method, params, sessionId: child });
      return;
    }
    for (const s of this.users) s.client.send(s.client.bound === s ? { method, params } : { method, params, sessionId: s.id });
  }

  /** The page went (its pane closed) or its debugger was taken away: every session on it ends. */
  gone() {
    for (const s of [...this.users]) s.client.ended(s);
    this.release();
  }

  leave(s: Session) {
    this.users.delete(s);
    for (const set of this.children.values()) set.delete(s);
    if (!this.users.size) this.release();
    else this.changed();
  }

  private release() {
    const d = this.page.debugger;
    d.removeListener("message", this.onMessage);
    d.removeListener("detach", this.onDetach);
    // Asked of a page already destroyed, isAttached throws too.
    try {
      if (this.mine && d.isAttached()) d.detach();
    } catch {
      /* the page is gone */
    }
    this.users.clear();
    this.drop(this);
  }
}

class Client {
  readonly sessions = new Map<string, Session>();
  /** A page connection's own session (/devtools/page/<id>): its messages carry no sessionId. */
  bound?: Session;
  private discover = false;
  private autoAttach = false;

  constructor(
    private readonly ws: WebSocket,
    private readonly ep: Endpoint,
    pageId?: string,
  ) {
    if (pageId) this.bound = this.attach(pageId);
  }

  send(m: unknown) {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(m));
  }

  private reply(m: Msg, out: { result?: unknown; error?: string; code?: number }) {
    const base = { id: m.id, ...(m.sessionId ? { sessionId: m.sessionId } : {}) };
    this.send(out.error !== undefined ? { ...base, error: { code: out.code ?? -32000, message: out.error } } : { ...base, result: out.result ?? {} });
  }

  private attach(pageId: string): Session {
    const s: Session = { id: sessionId(), pageId, client: this };
    this.ep.hub(pageId).users.add(s);
    this.sessions.set(s.id, s);
    this.ep.changed();
    return s;
  }

  /** A session whose page went: the client hears it detached. */
  ended(s: Session) {
    this.sessions.delete(s.id);
    if (this.bound === s) return void this.ws.close(1000, "The page closed.");
    this.send({ method: "Target.detachedFromTarget", params: { sessionId: s.id, targetId: s.pageId } });
  }

  close() {
    for (const s of this.sessions.values()) this.ep.hubs.get(s.pageId)?.leave(s);
    this.sessions.clear();
  }

  /** A page came, changed or went (CdpPages.onChange). */
  onPage(kind: "created" | "changed" | "destroyed", p: CdpPage) {
    if (kind === "destroyed") {
      if (this.discover) this.send({ method: "Target.targetDestroyed", params: { targetId: p.id } });
      return;
    }
    if (this.discover) this.send({ method: kind === "created" ? "Target.targetCreated" : "Target.targetInfoChanged", params: { targetInfo: targetInfo(p, this.ep.hubs.has(p.id), this.ep.contextId) } });
    if (kind === "created" && this.autoAttach) this.tryAttach(p);
  }

  /** Auto-attach to one page; a page that won't take a debugger (its DevTools open) is left out rather than failing the rest. */
  private tryAttach(p: CdpPage) {
    try {
      this.announce(this.attach(p.id), p);
    } catch {
      /* left out */
    }
  }

  private announce(s: Session, p: CdpPage) {
    this.send({ method: "Target.attachedToTarget", params: { sessionId: s.id, targetInfo: targetInfo(p, true, this.ep.contextId), waitingForDebugger: false } });
  }

  async message(raw: string) {
    let m: Msg;
    try {
      m = JSON.parse(raw) as Msg;
    } catch {
      return;
    }
    if (typeof m.id !== "number" || typeof m.method !== "string") return;
    try {
      // A page connection's messages, and any with a session, are for a page.
      const s = m.sessionId ? this.sessions.get(m.sessionId) : this.bound;
      if (s) return this.reply(m, { result: await this.forPage(s.pageId, m.method, m.params) });
      if (m.sessionId) {
        const child = [...this.ep.hubs.values()].find((h) => h.children.get(m.sessionId!)?.size);
        if (!child) return this.reply(m, { error: `Session with given id not found.` });
        return this.reply(m, { result: await child.page.debugger.sendCommand(m.method, m.params ?? {}, m.sessionId) });
      }
      this.reply(m, await this.forBrowser(m.method, m.params ?? {}));
    } catch (e) {
      this.reply(m, { error: (e as Error).message || "The command failed." });
    }
  }

  private forPage(pageId: string, method: string, params?: Record<string, unknown>) {
    // A pane comes forward the way a Chrome tab does.
    if (method === "Page.bringToFront") return (this.ep.pages.activate(pageId), {});
    const page = this.ep.pages.get(pageId);
    if (!page) throw new Error("The page has closed.");
    if (method === "Page.captureScreenshot") return this.screenshot(page, params ?? {});
    return page.debugger.sendCommand(method, params ?? {});
  }

  /**
   * A screenshot waits for the page to paint a frame, and a pane in a tab out of sight (or a window that's
   * hidden) paints none, so after a few seconds the picture is taken the other way (CdpPages.capture).
   */
  private async screenshot(page: CdpPage, params: Record<string, unknown>) {
    const direct = page.debugger.sendCommand("Page.captureScreenshot", params);
    const capture = this.ep.pages.capture;
    if (!capture) return direct;
    const late = Symbol("late");
    const first = await Promise.race([direct, new Promise<typeof late>((r) => setTimeout(() => r(late), this.ep.paintWaitMs))]);
    if (first !== late) return first;
    const data = await capture(page.id, { format: typeof params.format === "string" ? params.format : undefined, quality: typeof params.quality === "number" ? params.quality : undefined });
    return data ? { data } : direct;
  }

  private async forBrowser(method: string, p: Json): Promise<{ result?: unknown; error?: string; code?: number }> {
    const pages = this.ep.pages;
    switch (method) {
      case "Browser.getVersion":
        return { result: { protocolVersion: "1.3", product: pages.product, revision: "", userAgent: pages.userAgent, jsVersion: process.versions.v8 } };
      // The host stays open: a script ending its run doesn't close the app its pages are in.
      case "Browser.close":
      case "Browser.setDownloadBehavior":
      case "Browser.grantPermissions":
      case "Browser.resetPermissions":
      case "Browser.setPermission":
        return { result: {} };
      case "Browser.getWindowForTarget":
        return { result: { windowId: 1, bounds: { left: 0, top: 0, width: 1280, height: 800, windowState: "normal" } } };
      case "Target.getBrowserContexts":
        return { result: { browserContextIds: [] } };
      case "Target.getTargets":
        return { result: { targetInfos: pages.list().map((x) => targetInfo(x, this.ep.hubs.has(x.id), this.ep.contextId)) } };
      case "Target.getTargetInfo": {
        const x = typeof p.targetId === "string" ? pages.get(p.targetId) : undefined;
        if (p.targetId && !x) return { error: "No target with given id found." };
        return { result: { targetInfo: x ? targetInfo(x, this.ep.hubs.has(x.id), this.ep.contextId) : { targetId: this.ep.browserId, type: "browser", title: "", url: "", attached: true, canAccessOpener: false } } };
      }
      case "Target.setDiscoverTargets":
        this.discover = Boolean(p.discover);
        if (this.discover) for (const x of pages.list()) this.send({ method: "Target.targetCreated", params: { targetInfo: targetInfo(x, this.ep.hubs.has(x.id), this.ep.contextId) } });
        return { result: {} };
      case "Target.setAutoAttach":
        if (p.flatten === false) return { error: "Only flat sessions (flatten: true) are supported here." };
        if (p.autoAttach && !this.autoAttach) for (const x of pages.list()) this.tryAttach(x);
        this.autoAttach = Boolean(p.autoAttach);
        return { result: {} };
      case "Target.createTarget": {
        const id = await pages.create(typeof p.url === "string" && p.url ? p.url : "about:blank", { background: Boolean(p.background), newWindow: Boolean(p.newWindow) });
        return { result: { targetId: id } };
      }
      case "Target.attachToTarget": {
        if (p.flatten === false || p.flatten === undefined) return { error: "Only flat sessions (flatten: true) are supported here." };
        const x = typeof p.targetId === "string" ? pages.get(p.targetId) : undefined;
        if (!x) return { error: "No target with given id found." };
        const s = this.attach(x.id);
        this.announce(s, x);
        return { result: { sessionId: s.id } };
      }
      case "Target.detachFromTarget": {
        const s = typeof p.sessionId === "string" ? this.sessions.get(p.sessionId) : undefined;
        if (!s) return { error: "No session with given id found." };
        this.sessions.delete(s.id);
        this.ep.hubs.get(s.pageId)?.leave(s);
        this.send({ method: "Target.detachedFromTarget", params: { sessionId: s.id, targetId: s.pageId } });
        return { result: {} };
      }
      case "Target.activateTarget":
        if (typeof p.targetId !== "string" || !pages.get(p.targetId)) return { error: "No target with given id found." };
        pages.activate(p.targetId);
        return { result: {} };
      case "Target.closeTarget":
        if (typeof p.targetId !== "string" || !pages.close(p.targetId)) return { error: "No target with given id found." };
        return { result: { success: true } };
      case "Storage.getCookies":
        return { result: { cookies: await pages.cookies() } };
      case "Target.createBrowserContext":
        return { error: this.ep.oneProfileMessage };
      default:
        return { error: `'${method}' wasn't found`, code: -32601 };
    }
  }
}

class Endpoint {
  readonly hubs = new Map<string, Hub>();
  readonly clients = new Set<Client>();
  readonly browserId = randomUUID();
  /** How long a screenshot waits for a frame before the page is captured the other way. */
  paintWaitMs = 4000;
  /** The one browser context there is, as targets name it. */
  contextId = "DEFAULT";
  /** The answer to Target.createBrowserContext, which a host with one profile refuses. */
  oneProfileMessage = "This browser has one profile; open pages in it (Target.createTarget without a browserContextId).";

  constructor(
    readonly pages: CdpPages,
    /** Told whenever a session starts or ends, or a connection comes or goes (a pane shows it's being driven). */
    readonly changed: () => void = () => undefined,
  ) {}

  hub(pageId: string): Hub {
    let h = this.hubs.get(pageId);
    if (h) return h;
    const page = this.pages.get(pageId);
    if (!page) throw new Error("No target with given id found.");
    h = new Hub(page, (gone) => {
      if (this.hubs.get(pageId) === gone) this.hubs.delete(pageId);
      this.changed();
    }, this.changed);
    this.hubs.set(pageId, h);
    return h;
  }
}

export interface StartCdpOptions {
  /** How long a screenshot waits for the page to paint before CdpPages.capture is asked. Default 4000. */
  paintWaitMs?: number;
  /** The browserContextId targets carry. Default "DEFAULT". */
  contextId?: string;
  /** What Target.createBrowserContext answers (it's refused: the host has one profile). */
  oneProfileMessage?: string;
}

/**
 * Serve the host's pages as a DevTools endpoint on 127.0.0.1:port (0 picks a free one). `changed` is told
 * whenever a session starts or ends or a connection comes or goes. Rejects when the port is taken (a Chrome
 * with remote debugging, most likely).
 */
export function startCdp(pages: CdpPages, port: number, changed?: () => void, o: StartCdpOptions = {}): Promise<CdpServer> {
  const ep = new Endpoint(pages, changed);
  if (o.paintWaitMs !== undefined) ep.paintWaitMs = o.paintWaitMs;
  if (o.contextId !== undefined) ep.contextId = o.contextId;
  if (o.oneProfileMessage !== undefined) ep.oneProfileMessage = o.oneProfileMessage;
  // As Chrome does: a page's sessions are told they detached before anyone hears it was destroyed.
  const off = pages.onChange((kind, p) => {
    if (kind === "destroyed") ep.hubs.get(p.id)?.gone();
    for (const c of ep.clients) c.onPage(kind, p);
  });
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const server = createServer((req, res) => void http(req, res));
  const base = () => `127.0.0.1:${(server.address() as { port: number }).port}`;
  const pageJson = (p: CdpPage) => ({
    description: "",
    devtoolsFrontendUrl: "",
    id: p.id,
    title: p.title,
    type: "page",
    url: p.url,
    webSocketDebuggerUrl: `ws://${base()}/devtools/page/${p.id}`,
  });

  async function http(req: IncomingMessage, res: ServerResponse) {
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=UTF-8" });
      res.end(typeof body === "string" ? body : JSON.stringify(body, null, 2));
    };
    if (!LOCAL.test(req.headers.host ?? "")) return json(403, "Host header is specified and is not an IP address or localhost.");
    // Any site's no-cors request reaches this port; it mustn't open, bring forward or close a pane.
    if (fromWebPage(req)) return json(403, "Requests from a web page aren't answered here.");
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (path === "/json/version")
        return json(200, { Browser: pages.product, "Protocol-Version": "1.3", "User-Agent": pages.userAgent, "V8-Version": process.versions.v8, "WebKit-Version": "", webSocketDebuggerUrl: `ws://${base()}/devtools/browser/${ep.browserId}` });
      if (path === "/json" || path === "/json/list") return json(200, pages.list().map(pageJson));
      if (path === "/json/new") {
        if (req.method !== "PUT") return json(405, `Using unsafe HTTP verb ${req.method} to invoke /json/new. This action supports only PUT verb.`);
        const id = await pages.create(decodeURIComponent(url.search.slice(1)) || "about:blank", {});
        const p = pages.get(id);
        return p ? json(200, pageJson(p)) : json(500, "The page didn't open.");
      }
      const act = /^\/json\/(activate|close)\/(.+)$/.exec(path);
      if (act) {
        if (!pages.get(act[2])) return json(404, `No such target id: ${act[2]}`);
        if (act[1] === "activate") return (pages.activate(act[2]), json(200, "Target activated"));
        pages.close(act[2]);
        return json(200, "Target is closing");
      }
      json(404, "Unknown command.");
    } catch (e) {
      json(500, (e as Error).message);
    }
  }

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Node lets go of an upgrading socket's errors; one unheard here would be Electron's modal error box.
    socket.on("error", () => socket.destroy());
    const refuse = (status: string) => {
      socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    if (!LOCAL.test(req.headers.host ?? "")) return refuse("403 Forbidden");
    // A web page's WebSocket always says where it comes from; a script's doesn't. Any Origin, even this machine's.
    if (req.headers.origin || fromWebPage(req)) return refuse("403 Forbidden");
    const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const page = /^\/devtools\/page\/([^/]+)$/.exec(path)?.[1];
    if (path !== `/devtools/browser/${ep.browserId}` && !(page && pages.get(page))) return refuse("404 Not Found");
    wss.handleUpgrade(req, socket, head, (ws) => {
      let c: Client;
      try {
        c = new Client(ws, ep, page);
      } catch (e) {
        ws.close(1011, (e as Error).message.slice(0, 120));
        return;
      }
      ep.clients.add(c);
      ep.changed();
      ws.on("message", (data) => void c.message(String(data)));
      // A bad or oversized frame is this client's problem: without a listener it would be an uncaught exception in the host.
      ws.on("error", () => ws.terminate());
      ws.on("close", () => {
        ep.clients.delete(c);
        c.close();
        ep.changed();
      });
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", (e) => {
      off();
      reject(e);
    });
    server.listen(port, "127.0.0.1", () => {
      const actual = (server.address() as { port: number }).port;
      resolve({
        port: actual,
        browserUrl: `ws://127.0.0.1:${actual}/devtools/browser/${ep.browserId}`,
        clients: () => ep.clients.size,
        driving: (id) => ep.hubs.get(id)?.users.size ?? 0,
        close: () =>
          new Promise<void>((done) => {
            off();
            for (const h of [...ep.hubs.values()]) h.gone();
            for (const ws of wss.clients) ws.terminate();
            wss.close();
            server.close(() => done());
            server.closeAllConnections?.();
          }),
      });
    });
  });
}
