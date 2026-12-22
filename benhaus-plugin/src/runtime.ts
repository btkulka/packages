// The page side of a plug-in: what its view uses to talk to the Benhäus page it's drawn in. connect() does the MCP
// Apps handshake, puts the host's theme on the page (its style variables, which chat-blocks' page.css and
// plugin.css draw with), keeps the host told of the page's height, and resolves with the slot's input once it
// arrives; onInput() hears it again whenever it changes (the contact was edited, the app's data moved). save() hands
// the host data to keep; open() opens the app itself.
// A plug-in bundled by buildPlugin imports connect from "@btkulka/benhaus-plugin/runtime"; a hand-written page made
// with pluginPage uses the same thing as window.BenhausPlugin. Nothing here is imported at run time beyond protocol.ts.

import { APPS_PROTOCOL, M, PLUGIN_EXT, isRpc, type HostContext, type InitializeResult, type JsonRpcId, type PluginCapabilities, type RpcMessage } from "./protocol.js";

export interface PluginView<I = unknown> {
  /** The slot's input, as it last arrived. */
  input: I;
  /** What the host said about itself: theme, size, platform. */
  context: HostContext;
  /** What the host can do: keep data (save) and open the app (open). */
  can: PluginCapabilities;
  /** The input again, each time the host sends it. */
  onInput(cb: (input: I) => void): () => void;
  /** The host's theme or size changed. */
  onContext(cb: (c: HostContext) => void): () => void;
  /** Data for the host to keep; resolves with its answer. Rejects when it can't keep it, with the host's words. */
  save<R = unknown>(data: unknown): Promise<R>;
  /** Opens the plug-in's app, at a path of its own. */
  open(path?: string): Promise<void>;
  openLink(url: string): Promise<void>;
}

export interface ConnectOptions {
  /** The plug-in's name and version, for the host's logs. */
  name?: string;
  version?: string;
  /** Put the host's style variables and theme on the page. Default true. */
  theme?: boolean;
  /** How long to wait for the host, ms. Default 10 s. */
  timeoutMs?: number;
}

export function connect<I = unknown>(o: ConnectOptions = {}): Promise<PluginView<I>> {
  const host = window.parent;
  let next = 1;
  const pending = new Map<JsonRpcId, { ok: (v: unknown) => void; no: (e: Error) => void }>();
  const inputs = new Set<(i: I) => void>();
  const contexts = new Set<(c: HostContext) => void>();
  const post = (m: RpcMessage) => host.postMessage(m, "*");
  const notify = (method: string, params?: unknown) => post({ jsonrpc: "2.0", method, params });
  const request = <T>(method: string, params?: unknown) =>
    new Promise<T>((ok, no) => {
      const id = next++;
      pending.set(id, { ok: ok as (v: unknown) => void, no });
      post({ jsonrpc: "2.0", id, method, params });
    });

  const root = document.documentElement;
  const applyTheme = (c: HostContext) => {
    if (o.theme === false) return;
    for (const [k, v] of Object.entries(c.styles?.variables ?? {})) if (v) root.style.setProperty(k, v);
    if (c.theme) {
      root.dataset.theme = c.theme;
      root.style.colorScheme = c.theme;
    }
  };

  let lastHeight = 0;
  const resize = () => {
    const h = Math.ceil(document.body?.scrollHeight ?? root.scrollHeight);
    if (h === lastHeight) return;
    lastHeight = h;
    notify(M.sizeChanged, { width: Math.ceil(root.scrollWidth), height: h });
  };

  return new Promise<PluginView<I>>((resolve, reject) => {
    let view: PluginView<I> | undefined;
    let context: HostContext = {};
    let can: PluginCapabilities = {};
    const timer = setTimeout(() => !view && reject(new Error("The Benhäus page this plug-in is in didn't answer.")), o.timeoutMs ?? 10_000);

    addEventListener("message", (e: MessageEvent) => {
      if (e.source !== host || !isRpc(e.data)) return;
      const m = e.data;
      if ("result" in m || "error" in m) {
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        if ("error" in m) p.no(new Error(m.error.message));
        else p.ok(m.result);
        return;
      }
      const params = (m.params ?? {}) as Record<string, unknown>;
      if (m.method === M.toolInput) {
        const input = (params.arguments ?? {}) as I;
        if (!view) {
          clearTimeout(timer);
          view = {
            input,
            context,
            can,
            onInput: (cb) => (inputs.add(cb), () => void inputs.delete(cb)),
            onContext: (cb) => (contexts.add(cb), () => void contexts.delete(cb)),
            save: <R>(data: unknown) => (can.save ? request<R>(M.save, { data }) : Promise.reject(new Error("This page can't keep a plug-in's data."))),
            open: async (path?: string) => {
              if (can.open) await request(M.open, path ? { path } : {});
            },
            openLink: async (url: string) => {
              await request(M.openLink, { url });
            },
          };
          resolve(view);
        } else {
          view.input = input;
          inputs.forEach((cb) => cb(input));
        }
        requestAnimationFrame(resize);
        return;
      }
      if (m.method === M.contextChanged) {
        context = { ...context, ...(params as HostContext) };
        if (view) view.context = context;
        applyTheme(context);
        contexts.forEach((cb) => cb(context));
        return;
      }
      if (m.method === M.teardown && "id" in m) post({ jsonrpc: "2.0", id: m.id, result: {} });
    });

    request<InitializeResult>(M.initialize, {
      protocolVersion: APPS_PROTOCOL,
      appInfo: { name: o.name ?? "plugin", version: o.version ?? "0.0.0" },
      appCapabilities: { availableDisplayModes: ["inline"] },
    }).then(
      (r) => {
        context = r.hostContext ?? {};
        can = ((r.hostCapabilities?.experimental ?? {}) as Record<string, PluginCapabilities>)[PLUGIN_EXT] ?? {};
        applyTheme(context);
        notify(M.initialized);
        new ResizeObserver(resize).observe(document.body ?? root);
        resize();
      },
      (e: Error) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}
