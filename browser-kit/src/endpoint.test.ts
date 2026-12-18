// The DevTools endpoint a host serves from its own pages, against fake pages: what scripts (nhi-dash's sync,
// Playwright's connectOverCDP) rely on, without Electron. Ported from Benhäus's browserCdp tests.
import { request } from "node:http";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import WebSocket from "ws";
import { startCdp, type CdpServer } from "./endpoint.js";
import { fakePages } from "./fakes.test.js";

let server: CdpServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

function call(path: string, o: { method?: string; host?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: server!.port, path, method: o.method ?? "GET", headers: { host: o.host ?? `127.0.0.1:${server!.port}`, ...o.headers } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}
const get = (path: string, host?: string) => call(path, { host });

type Reply = { id: number; result?: Record<string, any>; error?: { code: number; message: string }; sessionId?: string };

async function connect(url: string, headers: Record<string, string> = {}) {
  const ws = new WebSocket(url, { headers });
  const got: Record<string, any>[] = [];
  ws.on("message", (d) => void got.push(JSON.parse(String(d))));
  await new Promise<void>((res, rej) => (ws.once("open", () => res()), ws.once("error", rej)));
  let seq = 0;
  const until = async (pred: (m: Record<string, any>) => boolean) => {
    for (let i = 0; i < 100; i++) {
      const hit = got.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("No such message arrived.");
  };
  const send = async (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Reply> => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return (await until((m) => m.id === id)) as Reply;
  };
  return { ws, got, send, until };
}

describe("the DevTools endpoint", () => {
  it("answers /json/version and /json/list with the host's pages alone, and only to this machine", async () => {
    const f = fakePages();
    f.add("https://www.instagram.com/accounts/insights/");
    server = await startCdp(f.api, 0);
    const v = JSON.parse((await get("/json/version")).body);
    assert.equal(v.Browser, "Chrome/142.0.0.0");
    assert.equal(v.webSocketDebuggerUrl, server.browserUrl);
    const list = JSON.parse((await get("/json/list")).body);
    assert.equal(list.length, 1);
    assert.equal(list[0].webSocketDebuggerUrl, `ws://127.0.0.1:${server.port}/devtools/page/p1`);
    assert.equal((await get("/json/version", "evil.example:9333")).status, 403);
  });

  it("opens a page only for a PUT to /json/new", async () => {
    const f = fakePages();
    server = await startCdp(f.api, 0);
    assert.equal((await get("/json/new?https://example.com/")).status, 405);
    assert.equal(f.pages.size, 0);
    const opened = await call("/json/new?https://example.com/", { method: "PUT" });
    assert.equal(opened.status, 200);
    assert.equal(JSON.parse(opened.body).url, "https://example.com/");
  });

  it("refuses what a web page sends", async () => {
    const f = fakePages();
    f.add("about:blank");
    server = await startCdp(f.api, 0);
    assert.equal((await call("/json/new?https://evil.example/", { method: "PUT", headers: { "sec-fetch-site": "cross-site" } })).status, 403);
    assert.equal((await call("/json/activate/p1", { headers: { origin: "https://evil.example" } })).status, 403);
    assert.equal((await call("/json/list", { headers: { origin: "null" } })).status, 403);
    assert.deepEqual(f.activated, []);
    await assert.rejects(connect(server.browserUrl, { Origin: "https://evil.example" }), /403/);
    const ok = await connect(server.browserUrl);
    assert.equal(server.clients(), 1);
    ok.ws.close();
  });

  it("attaches a flat session, routes its commands and events, and lets the debugger go after", async () => {
    const f = fakePages();
    const p = f.add("about:blank");
    server = await startCdp(f.api, 0, undefined, { contextId: "HOST" });
    const c = await connect(server.browserUrl);
    const targets = await c.send("Target.getTargets");
    assert.equal(targets.result!.targetInfos[0].browserContextId, "HOST");
    const { result } = await c.send("Target.attachToTarget", { targetId: "p1", flatten: true });
    const sessionId = String(result!.sessionId);
    assert.ok(p.debugger.attached);
    assert.equal(server.driving("p1"), 1);
    const nav = await c.send("Page.navigate", { url: "https://example.com" }, sessionId);
    assert.deepEqual(nav.result, { echo: "Page.navigate" });
    assert.equal((await c.send("Fail.please", {}, sessionId)).error!.message, "Nope.");
    p.debugger.emit("message", {}, "Page.loadEventFired", { timestamp: 1 });
    const ev = await c.until((m) => m.method === "Page.loadEventFired");
    assert.equal(ev.sessionId, sessionId);
    await c.send("Target.detachFromTarget", { sessionId });
    assert.equal(p.debugger.attached, false);
    c.ws.close();
  });

  it("answers the browser's own calls and refuses a second profile", async () => {
    const f = fakePages();
    server = await startCdp(f.api, 0, undefined, { oneProfileMessage: "One profile here." });
    const c = await connect(server.browserUrl);
    assert.equal((await c.send("Storage.getCookies")).result!.cookies[0].name, "sessionid");
    assert.equal((await c.send("Browser.getVersion")).result!.product, "Chrome/142.0.0.0");
    assert.deepEqual((await c.send("Browser.close")).result, {});
    assert.equal((await c.send("Target.createBrowserContext")).error!.message, "One profile here.");
    assert.deepEqual((await c.send("Nothing.here")).error, { code: -32601, message: "'Nothing.here' wasn't found" });
    c.ws.close();
  });

  it("takes a screenshot the other way when the page paints no frame", async () => {
    const f = fakePages();
    const p = f.add("about:blank");
    p.debugger.sendCommand = (method: string) => (method === "Page.captureScreenshot" ? new Promise(() => undefined) : Promise.resolve({}));
    f.api.capture = async (id, o) => `captured:${id}:${o.format ?? "png"}`;
    server = await startCdp(f.api, 0, undefined, { paintWaitMs: 50 });
    const c = await connect(server.browserUrl);
    const { result } = await c.send("Target.attachToTarget", { targetId: "p1", flatten: true });
    assert.deepEqual((await c.send("Page.captureScreenshot", { format: "jpeg" }, String(result!.sessionId))).result, { data: "captured:p1:jpeg" });
    c.ws.close();
  });
});
