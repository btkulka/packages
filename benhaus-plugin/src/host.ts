// The host side of a plug-in: what a Benhäus page uses to draw one. attachPlugin() takes an iframe already showing the
// plug-in's page (sandbox "allow-scripts", srcdoc withPolicy(html): see pluginFrameHtml) and answers it: the handshake
// with the page's theme, the slot's input once it's ready and again on setInput, its height, its saves and its asks
// to open the app or a link. Framework-free, so React, a plain page or a test can use it.

import { withPolicy, type PageCsp } from "@btkulka/chat-blocks";
import { APPS_PROTOCOL, M, PLUGIN_EXT, isRpc, type HostContext, type JsonRpcId, type PluginCapabilities, type RpcMessage } from "./protocol.js";

export interface AttachOptions<I> {
  /** The host's name, for the page. */
  name?: string;
  /** The slot's input: what the page draws. */
  input: I;
  /** The host's theme, size and platform, asked for when the page starts. */
  context: () => HostContext;
  /** Keeps the page's data; what it resolves with goes back to the page. Left out, the page can't save. */
  onSave?: (data: unknown) => Promise<unknown>;
  /** Opens the plug-in's app (at a path of its own). Left out, the page can't. */
  onOpen?: (path?: string) => void;
  /** An http(s) address the page asked to open. */
  onOpenLink?: (url: string) => void;
  /** The page's height, as it changes. */
  onHeight?: (height: number) => void;
  /** Where to listen for the page's messages. Default the global window (a test hands in its own). */
  window?: Pick<Window, "addEventListener" | "removeEventListener">;
}

export interface PluginHost<I> {
  /** New input for the page (the contact changed): sent at once if it's listening, else once it is. */
  setInput(input: I): void;
  /** The host's theme or size changed. */
  contextChanged(c: Partial<HostContext>): void;
  /** Stops answering the page. */
  detach(): void;
}

type FrameLike = { contentWindow: { postMessage(m: unknown, target: string): void } | null };

export function attachPlugin<I>(frame: FrameLike, o: AttachOptions<I>): PluginHost<I> {
  const w = o.window ?? window;
  let input = o.input;
  let ready = false;
  const page = () => frame.contentWindow;
  const post = (m: RpcMessage) => page()?.postMessage(m, "*");
  const reply = (id: JsonRpcId, result: unknown) => post({ jsonrpc: "2.0", id, result });
  const fail = (id: JsonRpcId, message: string, code = -32000) => post({ jsonrpc: "2.0", id, error: { code, message } });
  const sendInput = () => post({ jsonrpc: "2.0", method: M.toolInput, params: { arguments: input } });
  const can: PluginCapabilities = { save: !!o.onSave, open: !!o.onOpen };

  const onMessage = (e: MessageEvent) => {
    if (!page() || e.source !== page() || !isRpc(e.data) || !("method" in e.data)) return;
    const m = e.data;
    const id = "id" in m ? m.id : undefined;
    const params = (m.params ?? {}) as Record<string, unknown>;
    switch (m.method) {
      case M.initialize:
        if (id !== undefined)
          reply(id, {
            protocolVersion: APPS_PROTOCOL,
            hostInfo: { name: o.name ?? "benhaus", version: "0.1.0" },
            hostCapabilities: { openLinks: {}, logging: {}, experimental: { [PLUGIN_EXT]: can } },
            hostContext: o.context(),
          });
        return;
      case M.initialized:
        ready = true;
        sendInput();
        return;
      case M.sizeChanged:
        if (typeof params.height === "number" && params.height >= 0) o.onHeight?.(Math.ceil(params.height));
        return;
      case M.save:
        if (id === undefined) return;
        if (!o.onSave) return fail(id, "This page doesn't keep a plug-in's data.", -32601);
        o.onSave(params.data).then(
          (r) => reply(id, r ?? {}),
          (err: unknown) => fail(id, err instanceof Error ? err.message : String(err)),
        );
        return;
      case M.open:
        if (id === undefined) return;
        if (!o.onOpen) return fail(id, "This page can't open the app.", -32601);
        o.onOpen(typeof params.path === "string" ? params.path : undefined);
        reply(id, {});
        return;
      case M.openLink:
        if (id === undefined) return;
        if (typeof params.url === "string" && /^https?:\/\//i.test(params.url)) {
          o.onOpenLink?.(params.url);
          reply(id, {});
        } else fail(id, "Invalid URL");
        return;
      case M.displayMode:
        if (id !== undefined) reply(id, { mode: "inline" });
        return;
      case M.modelContext:
      case M.ping:
        if (id !== undefined) reply(id, {});
        return;
      case M.log:
        return;
      default:
        if (id !== undefined) fail(id, `${m.method} isn't available to a plug-in.`, -32601);
    }
  };
  w.addEventListener("message", onMessage as EventListener);
  return {
    setInput(next) {
      input = next;
      if (ready) sendInput();
    },
    contextChanged(c) {
      if (ready) post({ jsonrpc: "2.0", method: M.contextChanged, params: c });
    },
    detach() {
      w.removeEventListener("message", onMessage as EventListener);
    },
  };
}

/** A plug-in's page as its iframe's srcdoc: the page under a policy that lets it reach nothing but the domains named. */
export const pluginFrameHtml = (html: string, csp?: PageCsp): string => withPolicy(html, csp);

/** The iframe's sandbox: scripts only (no same origin, forms or popups). */
export const PLUGIN_SANDBOX = "allow-scripts";
