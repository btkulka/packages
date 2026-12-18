// Fake host pages for the endpoint, shared by the tests (named .test so it never ships or builds to CommonJS).
import { EventEmitter } from "node:events";
import type { CdpCookie, CdpDebugger, CdpPage, CdpPages } from "./endpoint.js";

export class FakeDebugger extends EventEmitter implements CdpDebugger {
  attached = false;
  sent: { method: string; params: unknown; sessionId?: string }[] = [];
  answer: (method: string, params: any) => unknown = (method) => ({ echo: method });
  isAttached() {
    return this.attached;
  }
  attach() {
    if (this.attached) throw new Error("Another debugger is already attached.");
    this.attached = true;
  }
  detach() {
    this.attached = false;
  }
  async sendCommand(method: string, params?: object, sessionId?: string): Promise<unknown> {
    this.sent.push({ method, params, sessionId });
    if (method === "Fail.please") throw new Error("Nope.");
    return this.answer(method, params);
  }
}

export function fakePages() {
  const pages = new Map<string, CdpPage & { debugger: FakeDebugger }>();
  const fns = new Set<(k: "created" | "changed" | "destroyed", p: CdpPage) => void>();
  const activated: string[] = [];
  let n = 0;
  const add = (url: string) => {
    const p = { id: `p${++n}`, url, title: "", debugger: new FakeDebugger() };
    pages.set(p.id, p);
    for (const f of fns) f("created", p);
    return p;
  };
  const api: CdpPages = {
    list: () => [...pages.values()],
    get: (id) => pages.get(id),
    create: async (url) => add(url).id,
    activate: (id) => void activated.push(id),
    close: (id) => {
      const p = pages.get(id);
      if (!p) return false;
      pages.delete(id);
      for (const f of fns) f("destroyed", p);
      return true;
    },
    cookies: async (): Promise<CdpCookie[]> => [{ name: "sessionid", value: "x", domain: ".instagram.com", path: "/", expires: -1, size: 10, httpOnly: true, secure: true, session: true }],
    onChange: (fn) => (fns.add(fn), () => fns.delete(fn)),
    product: "Chrome/142.0.0.0",
    userAgent: "Mozilla/5.0 Chrome/142.0.0.0",
  };
  return { api, pages, add, activated };
}

