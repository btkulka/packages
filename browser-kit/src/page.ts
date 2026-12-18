// Working one tab over a DevTools connection: a tab opened for a job and closed after, navigation that waits
// for the load, the JSON the page's own requests get back, a click where a person would click, and a fetch
// made from inside the page with its cookies. What nhi-dash's sync and capture kept writing by hand.
import { openTab, type CdpSession, type CdpTab, type CdpTransport, type OpenTabOptions } from "./cdp.js";

type SessionLike = Pick<CdpSession, "send" | "on">;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Open a tab, run `fn` with it, and close the tab whatever happens. */
export async function withTab<T>(t: CdpTransport, fn: (tab: CdpTab) => Promise<T>, opts: OpenTabOptions = {}): Promise<T> {
  const tab = await openTab(t, opts);
  try {
    return await fn(tab);
  } finally {
    await tab.close();
  }
}

export interface NavigateOptions {
  /** "load" (default) waits for Page.loadEventFired; "none" returns once the navigation is sent. */
  waitUntil?: "load" | "none";
  /** Reject when the page hasn't loaded in this long. Default 30000. */
  timeoutMs?: number;
}

/**
 * Navigate the session's page and (by default) wait for its load event. Enables the Page domain first. The
 * listener is set before the navigation is sent, so a fast page's load is never missed.
 */
export async function navigate(s: SessionLike, url: string, opts: NavigateOptions = {}): Promise<void> {
  await s.send("Page.enable");
  if (opts.waitUntil === "none") {
    await s.send("Page.navigate", { url });
    return;
  }
  const timeoutMs = opts.timeoutMs ?? 30_000;
  let off: () => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loaded = new Promise<void>((resolve, reject) => {
    off = s.on("Page.loadEventFired", () => resolve());
    timer = setTimeout(() => reject(new Error(`${url} did not finish loading within ${Math.round(timeoutMs / 1000)}s.`)), timeoutMs);
  });
  try {
    const r = await s.send<{ errorText?: string }>("Page.navigate", { url });
    if (r?.errorText) throw new Error(`Could not open ${url}: ${r.errorText}.`);
    await loaded;
  } finally {
    off();
    if (timer) clearTimeout(timer);
  }
}

/** A response's body as text (base64 bodies decoded). Network must be enabled on the session. */
export async function responseBody(s: Pick<CdpSession, "send">, requestId: string): Promise<string> {
  const { body, base64Encoded } = await s.send<{ body: string; base64Encoded?: boolean }>("Network.getResponseBody", { requestId });
  return base64Encoded ? Buffer.from(body, "base64").toString("utf8") : body;
}

/**
 * JSON as sites actually send it: the anti-hijacking prefixes Facebook and Google put in front (`for (;;);`,
 * `)]}'`) stripped, and a streamed answer (one JSON document per line) returned as an array. `undefined` when
 * the text isn't JSON.
 */
export function parseJsonLoose(text: string | null | undefined): unknown {
  if (text == null) return undefined;
  const s = String(text).replace(/^for \(;;\);/, "").replace(/^\)\]\}',?\n?/, "").trim();
  if (!s || (s[0] !== "{" && s[0] !== "[")) return undefined;
  try {
    return JSON.parse(s);
  } catch {
    const parts = s.split("\n").map((l) => {
      try {
        return JSON.parse(l) as unknown;
      } catch {
        return undefined;
      }
    });
    return parts.length > 1 && parts.every((p) => p !== undefined) ? parts : undefined;
  }
}

/** What a response looked like when it arrived (Network.responseReceived). */
export interface ResponseInfo {
  requestId: string;
  url: string;
  status: number;
  mimeType: string;
  type?: string;
}

export interface WaitForResponseOptions<T> {
  /** Only responses this accepts have their body read. Default: every response. */
  match?: (response: ResponseInfo) => boolean;
  /** Turn a body into the answer; null or undefined means "not this one, keep waiting". */
  read: (body: string, response: ResponseInfo) => T | null | undefined;
  /** Reject after this long. Default 30000. */
  timeoutMs?: number;
  /** The rejection's message on timeout. */
  timeoutMessage?: string;
}

/**
 * Start listening for the first response whose body `read` makes something of: a page's own API answer read
 * off the wire. Enables Network. Call it before the navigation that makes the request; await `.result` after.
 */
export async function waitForResponse<T>(s: SessionLike, opts: WaitForResponseOptions<T>): Promise<{ result: Promise<T>; cancel: () => void }> {
  await s.send("Network.enable");
  const timeoutMs = opts.timeoutMs ?? 30_000;
  let off: () => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const finish = () => {
    done = true;
    off();
    if (timer) clearTimeout(timer);
  };
  const result = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      finish();
      reject(new Error(opts.timeoutMessage ?? `No matching response within ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    off = s.on<{ requestId: string; type?: string; response: { url: string; status: number; mimeType?: string } }>("Network.responseReceived", (p) => {
      const info: ResponseInfo = { requestId: p.requestId, url: p.response?.url ?? "", status: p.response?.status ?? 0, mimeType: p.response?.mimeType ?? "", type: p.type };
      if (opts.match && !opts.match(info)) return;
      // The body is only there once loading has finished; a short wait for it beats a second listener.
      void (async () => {
        for (let i = 0; i < 20 && !done; i++) {
          try {
            const value = opts.read(await responseBody(s, info.requestId), info);
            if (value != null && !done) {
              finish();
              resolve(value);
            }
            return;
          } catch {
            await sleep(100);
          }
        }
      })();
    });
  });
  result.catch(() => {});
  return { result, cancel: finish };
}

/** Run an expression in the session's page; what the page throws comes back as an Error. */
async function run<T>(s: Pick<CdpSession, "send">, expression: string): Promise<T> {
  const r = await s.send<{ result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "The page threw.");
  return r.result?.value as T;
}

/**
 * The expression that finds where to click for a label: the smallest visible element whose text is exactly
 * the label, lifted to the control it sits in, scrolled into view. Answers its centre `{x, y}`, or null.
 */
export function clickTextScript(label: string): string {
  return `(() => {
  const want = ${JSON.stringify(label)};
  const controls = 'a, button, [role="button"], [role="tab"], [role="option"], [role="menuitem"], [role="menuitemradio"], [role="radio"]';
  const box = (e) => e.getBoundingClientRect();
  const hits = [...document.querySelectorAll(controls + ', li, label, span, div')]
    .filter((e) => e.offsetParent !== null && (e.innerText || '').trim() === want)
    .map((e) => e.closest(controls) || e)
    .filter((e) => box(e).width > 0 && box(e).height > 0)
    .sort((a, b) => box(a).width * box(a).height - box(b).width * box(b).height);
  if (!hits.length) return null;
  hits[0].scrollIntoView({ block: 'center' });
  const r = box(hits[0]);
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
})()`;
}

/** A real left click at a point: moved, pressed, released (pickers that ignore a synthetic .click() take this). */
export async function clickAt(s: Pick<CdpSession, "send">, x: number, y: number): Promise<void> {
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await s.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
}

/** Click the control whose text is exactly `label` (see clickTextScript). False when there's none. */
export async function clickText(s: Pick<CdpSession, "send">, label: string): Promise<boolean> {
  const at = await run<{ x: number; y: number } | null>(s, clickTextScript(label));
  if (!at) return false;
  await clickAt(s, at.x, at.y);
  return true;
}

export interface InPageResponse {
  status: number;
  text: string;
  /** The text read with parseJsonLoose; undefined when it isn't JSON. */
  json: unknown;
}

/**
 * A fetch made from inside the page, so it carries the page's origin and cookies (`credentials: "include"`
 * unless `init` says otherwise). The status comes back too: a 401 or a login page is a refusal, not data.
 */
export async function fetchInPage(s: Pick<CdpSession, "send">, url: string, init: Record<string, unknown> = {}): Promise<InPageResponse> {
  const raw = await run<string>(
    s,
    `fetch(${JSON.stringify(url)}, ${JSON.stringify({ credentials: "include", ...init })}).then((r) => r.text().then((t) => JSON.stringify({ status: r.status, text: t })))`,
  );
  const { status, text } = JSON.parse(raw) as { status: number; text: string };
  return { status, text, json: parseJsonLoose(text) };
}

/** One JSON answer a page's request got back. */
export interface CapturedResponse {
  /** ISO time it was read. */
  at: string;
  url: string;
  method: string;
  /** The request body: parsed when it was JSON or a form, else the text, or null. */
  post: unknown;
  status?: number;
  body: unknown;
}

export interface RecordResponsesOptions {
  /** Keep only these (the request and the URL); default all. */
  keep?: (url: string, request: { method: string; type?: string; mime?: string }) => boolean;
  /** Resource types kept. Default XHR, Fetch, Other. */
  types?: string[];
  /** Network buffer for bodies. Default 8 MB per resource, 8× that in all. */
  maxBodyBytes?: number;
  /** How many requests' headers are kept for headersFor. Default 200. */
  headerHistory?: number;
}

export interface ResponseRecorder {
  /** Everything recorded so far, oldest first. */
  readonly captures: CapturedResponse[];
  /** Resolves when every body asked for so far has been read. */
  settle(): Promise<void>;
  /** The headers of the latest request whose URL matches (an app's own bearer token, say). Held in memory only. */
  headersFor(pattern: RegExp): Record<string, string> | null;
  /** Forget what was recorded. */
  reset(): void;
  /** Stop listening. */
  stop(): void;
}

/**
 * Record the JSON every request of the page gets back: the URL, method, posted body, status and parsed body.
 * Enables Network with a buffer big enough to keep bodies until they're read.
 */
export async function recordResponses(s: SessionLike, opts: RecordResponsesOptions = {}): Promise<ResponseRecorder> {
  const maxBody = opts.maxBodyBytes ?? 8 * 1024 * 1024;
  const types = new Set(opts.types ?? ["XHR", "Fetch", "Other"]);
  const history = opts.headerHistory ?? 200;
  await s.send("Network.enable", { maxResourceBufferSize: maxBody, maxTotalBufferSize: maxBody * 8 });
  const requests = new Map<string, { url: string; method: string; post: string | null; type?: string; status?: number; mime?: string }>();
  const sent: { url: string; headers: Record<string, string> }[] = [];
  const pending = new Set<Promise<void>>();
  let captures: CapturedResponse[] = [];

  const offs = [
    s.on<{ requestId: string; type?: string; request: { url: string; method: string; postData?: string; headers?: Record<string, string> } }>("Network.requestWillBeSent", (p) => {
      if (p.request.method !== "OPTIONS") {
        sent.push({ url: p.request.url, headers: p.request.headers ?? {} });
        if (sent.length > history) sent.shift();
      }
      requests.set(p.requestId, { url: p.request.url, method: p.request.method, post: p.request.postData ?? null, type: p.type });
    }),
    s.on<{ requestId: string; type?: string; response: { url: string; status: number; mimeType?: string } }>("Network.responseReceived", (p) => {
      const r = requests.get(p.requestId) ?? { url: p.response.url, method: "GET", post: null };
      r.type = p.type ?? r.type;
      r.status = p.response.status;
      r.mime = p.response.mimeType ?? "";
      requests.set(p.requestId, r);
    }),
    s.on<{ requestId: string }>("Network.loadingFinished", (p) => {
      const r = requests.get(p.requestId);
      requests.delete(p.requestId);
      if (!r || !types.has(r.type ?? "") || !/json|javascript|text\/plain|text\/html/.test(r.mime ?? "")) return;
      if (opts.keep && !opts.keep(r.url, r)) return;
      const job: Promise<void> = responseBody(s, p.requestId)
        .then((text) => {
          const body = parseJsonLoose(text);
          if (body === undefined) return;
          let post: unknown = r.post;
          const postJson = parseJsonLoose(r.post);
          if (postJson !== undefined) post = postJson;
          else if (r.post && /=/.test(r.post) && !/\s/.test(r.post)) post = Object.fromEntries(new URLSearchParams(r.post));
          captures.push({ at: new Date().toISOString(), url: r.url, method: r.method, post, status: r.status, body });
        })
        .catch(() => {
          /* a body evicted before it was asked for */
        })
        .finally(() => pending.delete(job));
      pending.add(job);
    }),
  ];

  return {
    get captures() {
      return captures;
    },
    async settle() {
      await Promise.allSettled([...pending]);
    },
    headersFor(pattern) {
      const hit = [...sent].reverse().find((h) => pattern.test(h.url));
      return hit ? { ...hit.headers } : null;
    },
    reset() {
      captures = [];
    },
    stop() {
      for (const off of offs) off();
    },
  };
}
