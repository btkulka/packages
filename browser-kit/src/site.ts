// A browser for one site's work, through the app's own Playwright: attach to the automation Chrome when one is
// running (its tabs, its sign-ins), else launch the installed Chrome on the site's own profile. And, for a
// process that runs for hours, one shared window per profile handed out as leases. From candybar-manager's
// launchBrowser.mjs. This package never imports Playwright: the app passes its `chromium` in.
import { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
import { profileInUse, ProfileInUseError } from "./chrome.js";
import { devToolsEndpoint, discoverDevTools, type FetchLike } from "./devtools.js";
import { DESKTOP_VIEWPORT, launchPersistent, type ChannelOptions, type ChromiumLike, type LaunchedChannel } from "./playwright.js";

/** The part of a Playwright Page used here. */
export interface PageLike {
  isClosed(): boolean;
  close(): Promise<void>;
  opener(): Promise<PageLike | null>;
  once(event: "close", listener: () => void): unknown;
}

/** The part of a Playwright BrowserContext used here. */
export interface ContextLike<P extends PageLike = PageLike> {
  pages(): P[];
  newPage(): Promise<P>;
  on(event: "page", listener: (page: P) => void): unknown;
  off(event: "page", listener: (page: P) => void): unknown;
}

/** The part of a Playwright Browser (from connectOverCDP) used here. */
export interface BrowserLike<C = ContextLike> {
  contexts(): C[];
  newContext(): Promise<C>;
  close(): Promise<void>;
}

/** `chromium.connectOverCDP`, from the app's own Playwright. */
export interface CdpConnector<B = BrowserLike> {
  connectOverCDP(endpointURL: string, options?: any): Promise<B>;
}

/**
 * A window onto a Chrome someone else started. It looks enough like a persistent BrowserContext (pages(),
 * newPage(), on("page") for pop-ups, waitForEvent, close()) but only ever sees the tabs opened through it and
 * their pop-ups, and close() closes those tabs and disconnects: Chrome, and every tab the person has open, stays.
 */
export class AttachedContext<P extends PageLike = PageLike> extends EventEmitter {
  readonly attached = true;
  private readonly mine = new Set<P>();
  private readonly onPage = async (p: P) => {
    let opener: PageLike | null = null;
    try {
      opener = await p.opener();
    } catch {
      /* page already gone */
    }
    if (opener && this.mine.has(opener as P)) {
      this.track(p);
      this.emit("page", p);
    }
  };

  constructor(
    readonly browser: BrowserLike<ContextLike<P>>,
    readonly context: ContextLike<P>,
    readonly endpoint: string,
  ) {
    super();
    context.on("page", this.onPage);
  }

  private track(p: P) {
    this.mine.add(p);
    p.once("close", () => this.mine.delete(p));
  }

  /** The open tabs this context opened (and their pop-ups). */
  pages(): P[] {
    return [...this.mine].filter((p) => !p.isClosed());
  }

  async newPage(): Promise<P> {
    const p = await this.context.newPage();
    this.track(p);
    return p;
  }

  waitForEvent(name: string, opts: { timeout?: number } = {}): Promise<unknown> {
    const timeout = opts.timeout ?? 30_000;
    return new Promise((resolve, reject) => {
      const h = (v: unknown) => {
        clearTimeout(t);
        resolve(v);
      };
      const t = setTimeout(() => {
        this.off(name, h);
        reject(new Error(`waitForEvent(${name}) timed out`));
      }, timeout);
      this.once(name, h);
    });
  }

  /** Close this context's tabs and disconnect. Chrome keeps running. */
  async close(): Promise<void> {
    for (const p of this.pages()) {
      try {
        await p.close();
      } catch {
        /* already closed */
      }
    }
    try {
      this.context.off("page", this.onPage);
    } catch {
      /* disconnected */
    }
    try {
      await this.browser.close();
    } catch {
      /* already disconnected */
    }
    this.emit("close");
  }
}

/**
 * `chromium.connectOverCDP` to a running Chrome, wrapped as an AttachedContext on its default context (the
 * signed-in profile). `endpoint` is a port or an http://host:port URL.
 */
export async function attachOverCdp<P extends PageLike>(
  chromium: CdpConnector<BrowserLike<ContextLike<P>>>,
  endpoint: string | number,
  options?: Record<string, unknown>,
): Promise<AttachedContext<P>> {
  const url = devToolsEndpoint(endpoint);
  const browser = await chromium.connectOverCDP(url, options);
  const context = browser.contexts()[0] ?? (await browser.newContext());
  return new AttachedContext<P>(browser, context, url);
}

export interface SiteBrowserOptions extends ChannelOptions {
  /** The profile folder for the launch path, one per site so sign-ins stay apart. */
  userDataDir: string;
  /**
   * A running Chrome to attach to first: a port or http://host:port. Absent, null or false never attaches.
   * Chrome 136+ refuses a debugging port on its default profile, so this is an automation Chrome started on
   * its own --user-data-dir (launchChrome), not the everyday one.
   */
  attach?: string | number | null | false;
  /** How long the attach probe waits for /json/version. Default 800. */
  attachTimeoutMs?: number;
  /** Default false: signing in by hand is the common case. */
  headless?: boolean;
  /** Default DESKTOP_VIEWPORT. null leaves Playwright's. */
  viewport?: { width: number; height: number } | null;
  fetch?: FetchLike;
  /** Anything else launchPersistentContext takes. */
  launchOptions?: Record<string, unknown>;
}

export interface SiteBrowser<C, P extends PageLike> {
  context: C | AttachedContext<P>;
  attached: boolean;
  channel: LaunchedChannel | "attached";
}

/**
 * Attach to a running Chrome when one answers at `attach`, else launch the installed Chrome on the site's own
 * persistent profile (launchPersistent: stealth flags, no first-run pages, a desktop viewport, Playwright's
 * bundled Chromium as the fallback). A profile another Chrome holds is refused with ProfileInUseError rather
 * than Playwright's "browser has been closed".
 */
export async function openSiteBrowser<C, P extends PageLike = PageLike>(
  chromium: Pick<ChromiumLike<C>, "launchPersistentContext"> & Partial<CdpConnector<BrowserLike<ContextLike<P>>>>,
  opts: SiteBrowserOptions,
): Promise<SiteBrowser<C, P>> {
  if (opts.attach !== undefined && opts.attach !== null && opts.attach !== false) {
    const found = await discoverDevTools(opts.attach, { fetch: opts.fetch, timeoutMs: opts.attachTimeoutMs ?? 800 });
    if (found && chromium.connectOverCDP) {
      const context = await attachOverCdp<P>(chromium as CdpConnector<BrowserLike<ContextLike<P>>>, found.endpoint);
      opts.log?.(`attached to ${found.browser || "Chrome"} at ${found.endpoint}`);
      return { context, attached: true, channel: "attached" };
    }
  }
  mkdirSync(opts.userDataDir, { recursive: true });
  const held = profileInUse(opts.userDataDir);
  if (held) throw new ProfileInUseError(opts.userDataDir, held.pid);
  const { attach: _a, attachTimeoutMs: _t, fetch: _f, launchOptions, viewport, headless, args, ...channel } = opts;
  const { context, channel: how } = await launchPersistent(chromium, {
    ...launchOptions,
    ...channel,
    headless: headless ?? false,
    viewport: viewport === undefined ? { ...DESKTOP_VIEWPORT } : viewport,
    args: ["--no-first-run", "--no-default-browser-check", ...(args ?? [])],
  });
  return { context, attached: false, channel: how };
}

/** What SharedContexts needs of a context: Playwright's BrowserContext and AttachedContext both fit. */
export interface ShareableContext {
  pages(): { isClosed(): boolean; close(): Promise<void> }[];
  newPage(...args: any[]): Promise<{ isClosed(): boolean; close(): Promise<void> }>;
  close(): Promise<void>;
  on?(event: "close", listener: () => void): unknown;
}

interface SharedEntry {
  ctx: Promise<ShareableContext>;
  leases: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * Leases on one context per key (a site's profile), for a process that runs for hours and wants a browser per
 * call: the first acquire opens it, later ones get the same window. A lease's close() closes the tabs that
 * caller opened (never the last one, so the signed-in window stays) and releases; the context is closed after
 * `idleMs` with no lease, or by closeAll(). A window the person closes is forgotten and reopened next time.
 */
export class SharedContexts {
  private readonly entries = new Map<string, SharedEntry>();
  idleMs: number;

  constructor(opts: { idleMs?: number } = {}) {
    this.idleMs = opts.idleMs ?? 10 * 60_000;
  }

  /** Keys with a context open (or opening). */
  keys(): string[] {
    return [...this.entries.keys()];
  }

  async acquire<C extends ShareableContext>(key: string, open: () => Promise<C>): Promise<C> {
    let entry = this.entries.get(key);
    if (!entry) {
      const mine: SharedEntry = { ctx: open(), leases: 0, idleTimer: null };
      entry = mine;
      this.entries.set(key, mine);
      mine.ctx.then(
        (ctx) => {
          ctx.on?.("close", () => {
            if (this.entries.get(key) === mine) this.entries.delete(key);
          });
        },
        () => {
          if (this.entries.get(key) === mine) this.entries.delete(key);
        },
      );
    }
    const ctx = (await entry.ctx) as C;
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    entry.leases++;
    const held = entry;
    return lease(ctx, () => {
      held.leases = Math.max(0, held.leases - 1);
      if (held.leases > 0 || this.entries.get(key) !== held) return;
      held.idleTimer = setTimeout(() => {
        if (this.entries.get(key) !== held || held.leases > 0) return;
        this.entries.delete(key);
        ctx.close().catch(() => {});
      }, this.idleMs);
      held.idleTimer.unref?.();
    });
  }

  /** Close every context now (before handing a profile to another process, which can't open one Chrome holds). */
  async closeAll(): Promise<void> {
    const all = [...this.entries.values()];
    this.entries.clear();
    await Promise.all(
      all.map(async (e) => {
        if (e.idleTimer) clearTimeout(e.idleTimer);
        try {
          await (await e.ctx).close();
        } catch {
          /* already gone */
        }
      }),
    );
  }
}

/** The context behind a lease: close() tidies this caller's tabs and releases instead of closing. */
function lease<C extends ShareableContext>(ctx: C, release: () => void): C {
  const opened = new Set<{ isClosed(): boolean; close(): Promise<void> }>();
  let released = false;
  return new Proxy(ctx, {
    get(target, prop) {
      if (prop === "close") {
        return async () => {
          if (released) return;
          released = true;
          for (const p of opened) {
            if (p.isClosed()) continue;
            if (target.pages().length <= 1) break;
            try {
              await p.close();
            } catch {
              /* already closed */
            }
          }
          release();
        };
      }
      if (prop === "newPage") {
        return async (...args: unknown[]) => {
          const p = await target.newPage(...args);
          opened.add(p);
          return p;
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
}
