import assert from "node:assert/strict";
import { test } from "node:test";
import { attachPlugin } from "./host.js";
import { M, PLUGIN_EXT, pageHash } from "./protocol.js";
import { pluginPage } from "./page.js";

/** A page and a window to listen on, as the host sees them: what it posts, and messages arriving from the page. */
function fakes() {
  const sent: { method?: string; id?: number; result?: unknown; error?: { message: string }; params?: unknown }[] = [];
  const page = { postMessage: (m: unknown) => void sent.push(m as (typeof sent)[number]) };
  let listener: ((e: { source: unknown; data: unknown }) => void) | undefined;
  const win = {
    addEventListener: (_: string, f: unknown) => void (listener = f as typeof listener),
    removeEventListener: () => void (listener = undefined),
  };
  const fromPage = (data: unknown, source: unknown = page) => listener?.({ source, data });
  return { sent, frame: { contentWindow: page }, win: win as unknown as Window, fromPage, listening: () => !!listener };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

test("the handshake, then the input, again on change; saves go to onSave and back", async () => {
  const f = fakes();
  const saved: unknown[] = [];
  const host = attachPlugin(f.frame, {
    input: { n: 1 },
    context: () => ({ theme: "dark", styles: { variables: { "--ck-ink": "#fff" } } }),
    onSave: async (d) => (saved.push(d), { rev: 2 }),
    window: f.win,
  });
  // Input waits for the page to be ready.
  host.setInput({ n: 2 });
  assert.equal(f.sent.length, 0);
  f.fromPage({ jsonrpc: "2.0", id: 1, method: M.initialize, params: {} });
  const init = f.sent[0].result as { hostCapabilities: { experimental: Record<string, unknown> }; hostContext: { theme: string } };
  assert.deepEqual(init.hostCapabilities.experimental[PLUGIN_EXT], { save: true, open: false });
  assert.equal(init.hostContext.theme, "dark");
  f.fromPage({ jsonrpc: "2.0", method: M.initialized });
  assert.deepEqual(f.sent[1], { jsonrpc: "2.0", method: M.toolInput, params: { arguments: { n: 2 } } });
  host.setInput({ n: 3 });
  assert.deepEqual((f.sent[2].params as { arguments: unknown }).arguments, { n: 3 });

  f.fromPage({ jsonrpc: "2.0", id: 2, method: M.save, params: { data: { note: "hi" } } });
  await flush();
  assert.deepEqual(saved, [{ note: "hi" }]);
  assert.deepEqual(f.sent[3], { jsonrpc: "2.0", id: 2, result: { rev: 2 } });

  // Open isn't offered, so it's refused; a message from anything but the page is ignored.
  f.fromPage({ jsonrpc: "2.0", id: 3, method: M.open, params: {} });
  assert.match(f.sent[4].error?.message ?? "", /can't open/);
  f.fromPage({ jsonrpc: "2.0", id: 4, method: M.save, params: { data: 1 } }, {});
  await flush();
  assert.equal(f.sent.length, 5);

  host.detach();
  assert.equal(f.listening(), false);
});

test("a failed save says why; heights and links reach the host", async () => {
  const f = fakes();
  const heights: number[] = [];
  const links: string[] = [];
  attachPlugin(f.frame, {
    input: {},
    context: () => ({}),
    onSave: async () => {
      throw new Error("Benhäus is busy");
    },
    onHeight: (h) => heights.push(h),
    onOpenLink: (u) => links.push(u),
    window: f.win,
  });
  f.fromPage({ jsonrpc: "2.0", id: 1, method: M.save, params: { data: {} } });
  await flush();
  assert.equal(f.sent[0].error?.message, "Benhäus is busy");
  f.fromPage({ jsonrpc: "2.0", method: M.sizeChanged, params: { height: 120.4 } });
  assert.deepEqual(heights, [121]);
  f.fromPage({ jsonrpc: "2.0", id: 2, method: M.openLink, params: { url: "javascript:alert(1)" } });
  f.fromPage({ jsonrpc: "2.0", id: 3, method: M.openLink, params: { url: "https://example.com" } });
  assert.deepEqual(links, ["https://example.com"]);
});

test("a page made whole carries the runtime unless it's bundled, and never closes its own script early", () => {
  const page = pluginPage({ title: "T", script: "const s = '</script>';" });
  assert.match(page, /var BenhausPlugin=/);
  assert.doesNotMatch(page, /'<\/script>'/);
  assert.doesNotMatch(pluginPage({ script: "1", bundled: true }), /var BenhausPlugin=/);
  assert.equal(pageHash("a"), pageHash("a"));
  assert.notEqual(pageHash("a"), pageHash("b"));
});
