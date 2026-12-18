// No Chrome needed: the client talks to the package's own endpoint serving fake pages, Chrome is "found" and
// "launched" through fakes, and Playwright is a fake chromium.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, it } from "node:test";
import { startCdp, type CdpServer } from "./endpoint.js";
import { fakePages } from "./fakes.test.js";
import {
  AttachedContext,
  chromeArgs,
  chromeCandidates,
  clickText,
  connectChrome,
  devToolsEndpoint,
  discoverDevTools,
  evaluate,
  fetchInPage,
  findChrome,
  launchChrome,
  launchPersistent,
  listTargets,
  navigate,
  openSiteBrowser,
  parseJsonLoose,
  profileInUse,
  recordResponses,
  SharedContexts,
  waitForResponse,
  withTab,
  type FetchLike,
} from "./index.js";

const json = (body: unknown, ok = true): FetchLike => async () => ({ ok, status: ok ? 200 : 404, text: async () => JSON.stringify(body) });
const VERSION = { Browser: "Chrome/142.0.0.0", "User-Agent": "UA", "Protocol-Version": "1.3", webSocketDebuggerUrl: "ws://127.0.0.1:9/devtools/browser/x" };

let server: CdpServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

describe("devtools discovery", () => {
  it("names endpoints and reads /json/version", async () => {
    assert.equal(devToolsEndpoint(9334), "http://127.0.0.1:9334");
    assert.equal(devToolsEndpoint("http://localhost:9222//"), "http://localhost:9222");
    const found = await discoverDevTools(9222, { fetch: json(VERSION) });
    assert.equal(found?.wsUrl, VERSION.webSocketDebuggerUrl);
    assert.equal(found?.browser, "Chrome/142.0.0.0");
    assert.equal(await discoverDevTools(9222, { fetch: json({}, false) }), null);
    assert.equal(await discoverDevTools(9222, { fetch: async () => Promise.reject(new Error("ECONNREFUSED")) }), null);
  });
});

describe("finding and launching Chrome", () => {
  it("looks where the apps looked, override and env first", () => {
    const env = { LOCALAPPDATA: "C:\\Users\\x\\AppData\\Local", ProgramFiles: "C:\\Program Files" };
    const c = chromeCandidates({ platform: "win32", env });
    assert.ok(c[0].endsWith(join("Google", "Chrome", "Application", "chrome.exe")));
    assert.ok(c.some((p) => p.startsWith(env.LOCALAPPDATA)));
    assert.equal(findChrome({ override: "/my/chrome", exists: (p) => p === "/my/chrome" }), "/my/chrome");
    assert.equal(findChrome({ envVars: ["NHI_CHROME"], env: { NHI_CHROME: "/nhi/chrome" }, exists: (p) => p === "/nhi/chrome" }), "/nhi/chrome");
    assert.equal(findChrome({ platform: "linux", env: {}, exists: (p) => p === "/usr/bin/chromium" }), "/usr/bin/chromium");
    assert.equal(findChrome({ platform: "linux", env: {}, exists: () => false }), null);
  });

  it("passes the flags nhi-dash's launcher did and waits for DevTools", async () => {
    assert.deepEqual(chromeArgs({ port: 9334, userDataDir: "/p" }), [
      "--remote-debugging-port=9334",
      "--user-data-dir=/p",
      "--no-first-run",
      "--no-default-browser-check",
      "--new-window",
      "about:blank",
    ]);
    const dir = mkdtempSync(join(tmpdir(), "browser-kit-"));
    try {
      assert.equal(profileInUse(dir), null);
      const spawned: { cmd: string; args: string[] }[] = [];
      const child = Object.assign(new EventEmitter(), { pid: 4242, unref() {} });
      const launched = await launchChrome({
        userDataDir: join(dir, "site"),
        port: 9334,
        executablePath: "/chrome",
        urls: ["https://example.com"],
        fetch: json(VERSION),
        spawn: (cmd, args) => (spawned.push({ cmd, args }), child as any),
      });
      assert.equal(launched.pid, 4242);
      assert.equal(launched.endpoint, "http://127.0.0.1:9334");
      assert.equal(launched.devtools?.browser, "Chrome/142.0.0.0");
      assert.equal(spawned[0].cmd, "/chrome");
      assert.equal(spawned[0].args.at(-1), "https://example.com");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the DevTools client against an endpoint", () => {
  it("connects, opens a tab, navigates, evaluates, reads a response off the wire, clicks and fetches in the page", async () => {
    const f = fakePages();
    f.add("https://already.open/");
    // Each new page answers like a small Chrome tab.
    const created = f.api.create;
    f.api.create = async (url, o) => {
      const id = await created(url, o);
      const page = f.pages.get(id)!;
      const d = page.debugger;
      d.answer = (method, params) => {
        if (method === "Page.navigate") {
          setTimeout(() => {
            d.emit("message", {}, "Network.requestWillBeSent", { requestId: "r1", type: "Fetch", request: { url: "https://api.example/q?token=x", method: "POST", postData: '{"q":1}', headers: { authorization: "Bearer t" } } });
            d.emit("message", {}, "Network.responseReceived", { requestId: "r1", type: "Fetch", response: { url: "https://api.example/q?token=x", status: 200, mimeType: "application/json" } });
            d.emit("message", {}, "Network.loadingFinished", { requestId: "r1" });
            d.emit("message", {}, "Page.loadEventFired", { timestamp: 1 });
          }, 10);
          return { frameId: "f" };
        }
        if (method === "Network.getResponseBody") return { body: Buffer.from(")]}'\n{\"followers\":7}").toString("base64"), base64Encoded: true };
        if (method === "Runtime.evaluate") {
          const e = String(params.expression);
          if (e.startsWith("fetch(")) return { result: { value: JSON.stringify({ status: 401, text: '{"error":"no"}' }) } };
          if (e.includes("const want")) return { result: { value: { x: 10, y: 20 } } };
          if (e === "boom") return { exceptionDetails: { text: "Uncaught", exception: { description: "Error: boom" } } };
          return { result: { value: 2 } };
        }
        return {};
      };
      return id;
    };
    server = await startCdp(f.api, 0);
    const { connection, devtools } = await connectChrome(server.port);
    assert.equal(devtools.browser, "Chrome/142.0.0.0");
    try {
      assert.deepEqual((await listTargets(connection)).map((t) => t.url), ["https://already.open/"]);
      const followers = await withTab(
        connection,
        async (tab) => {
          const s = tab.session;
          const rec = await recordResponses(s);
          const wanted = await waitForResponse(s, {
            match: (r) => r.url.includes("api.example"),
            read: (body) => (parseJsonLoose(body) as { followers?: number } | undefined)?.followers,
          });
          await navigate(s, "https://example.com/");
          const n = await wanted.result;
          await rec.settle();
          assert.equal(rec.captures.length, 1);
          assert.deepEqual(rec.captures[0].post, { q: 1 });
          assert.equal(rec.headersFor(/api\.example/)?.authorization, "Bearer t");
          rec.stop();
          assert.equal(await evaluate(s, "1+1"), 2);
          await assert.rejects(evaluate(s, "boom"), /boom/);
          assert.equal(await clickText(s, "Insights"), true);
          const sent = f.pages.get(tab.targetId)!.debugger.sent.filter((x) => x.method === "Input.dispatchMouseEvent");
          assert.deepEqual(sent.map((x) => (x.params as { type: string }).type), ["mouseMoved", "mousePressed", "mouseReleased"]);
          const r = await fetchInPage(s, "https://api.example/me");
          assert.equal(r.status, 401);
          assert.deepEqual(r.json, { error: "no" });
          return n;
        },
        { background: true },
      );
      assert.equal(followers, 7);
      // The tab was closed after.
      assert.equal(f.pages.size, 1);
    } finally {
      connection.close();
      await connection.closed;
    }
  });

  it("reads JSON the way sites send it", () => {
    assert.deepEqual(parseJsonLoose('for (;;);{"a":1}'), { a: 1 });
    assert.deepEqual(parseJsonLoose('{"a":1}\n{"b":2}'), [{ a: 1 }, { b: 2 }]);
    assert.equal(parseJsonLoose("<html>"), undefined);
  });
});

function fakeContext() {
  const ctx = new EventEmitter() as EventEmitter & { pages(): any[]; newPage(): Promise<any>; close(): Promise<void>; closed: boolean };
  const pages: any[] = [];
  const makePage = () => {
    const page = { closed: false, isClosed() { return this.closed; }, async close() { this.closed = true; pages.splice(pages.indexOf(this), 1); } };
    pages.push(page);
    return page;
  };
  makePage();
  ctx.pages = () => [...pages];
  ctx.newPage = async () => makePage();
  ctx.closed = false;
  ctx.close = async () => {
    ctx.closed = true;
    ctx.emit("close");
  };
  return ctx;
}

describe("Playwright, passed in", () => {
  it("launches the installed Chrome with the tells off, and falls back to the bundled Chromium when it's missing", async () => {
    const calls: any[] = [];
    const chromium = {
      async launchPersistentContext(dir: string, o: any) {
        calls.push({ dir, ...o });
        if (o.channel === "chrome") throw new Error("Chromium distribution 'chrome' is not found at C:\\x");
        return { ctx: true };
      },
      async launch() {
        return {};
      },
    };
    const dir = mkdtempSync(join(tmpdir(), "browser-kit-"));
    try {
      const r = await launchPersistent(chromium, { userDataDir: dir, headless: true });
      assert.equal(r.channel, "bundled");
      assert.equal(calls[0].channel, "chrome");
      assert.ok(calls[0].args.includes("--disable-blink-features=AutomationControlled"));
      assert.deepEqual(calls[0].ignoreDefaultArgs, ["--enable-automation"]);
      assert.equal(calls[1].channel, undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("attaches over CDP when a Chrome answers, and sees only the tabs it opened", async () => {
    const theirs = { isClosed: () => false, close: async () => assert.fail("closed someone else's tab"), opener: async () => null, once() {} };
    const context = Object.assign(new EventEmitter(), {
      pages: () => [theirs],
      newPage: async () => {
        const p: any = Object.assign(new EventEmitter(), { closed: false, opener: async () => null });
        p.isClosed = () => p.closed;
        p.close = async () => {
          p.closed = true;
          p.emit("close");
        };
        return p;
      },
    });
    let disconnected = false;
    let connectedTo = "";
    const chromium = {
      launchPersistentContext: async () => assert.fail("launched instead of attaching"),
      connectOverCDP: async (url: string) => ((connectedTo = url), { contexts: () => [context], newContext: async () => context, close: async () => void (disconnected = true) }),
    };
    const r = await openSiteBrowser(chromium as any, { userDataDir: join(tmpdir(), "unused"), attach: 9222, fetch: json(VERSION) });
    assert.equal(r.attached, true);
    assert.equal(connectedTo, "http://127.0.0.1:9222");
    const ctx = r.context as AttachedContext<any>;
    assert.ok(ctx instanceof AttachedContext);
    assert.deepEqual(ctx.pages(), []);
    const mine = await ctx.newPage();
    assert.deepEqual(ctx.pages(), [mine]);
    await ctx.close();
    assert.equal(mine.isClosed(), true);
    assert.equal(disconnected, true);
  });

  it("shares one window per profile, closing only a caller's extra tabs", async () => {
    const shared = new SharedContexts({ idleMs: 20 });
    let opens = 0;
    const ctx = fakeContext();
    const a = await shared.acquire("qobuz", async () => (opens++, ctx));
    await a.newPage();
    assert.equal(ctx.pages().length, 2);
    await a.close();
    assert.equal(ctx.pages().length, 1);
    assert.equal(ctx.closed, false);
    const b = await shared.acquire("qobuz", async () => (opens++, ctx));
    assert.equal(opens, 1);
    await b.close();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(ctx.closed, true);
    assert.deepEqual(shared.keys(), []);
    await shared.closeAll();
  });
});

describe("CommonJS", () => {
  it("loads through require, as nhi-dashboard does", () => {
    const req = createRequire(resolve("package.json"));
    const cjs = req("./dist/cjs/index.js");
    assert.equal(typeof cjs.connectCdp, "function");
    assert.equal(typeof cjs.findChrome, "function");
    assert.equal(typeof req("./dist/cjs/endpoint.js").startCdp, "function");
  });
});
