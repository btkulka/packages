# @btkulka/benhaus-plugin

Benhäus plug-ins: views an app hands Benhäus to draw inside one of its pages, a "slot". Contacts' "In your apps" is the first slot (see `@btkulka/contacts-plugin`). Benhäus keeps the page and the app's data with it, so a plug-in shows with its app closed, on the phone remote and on the owner's other computers.

A plug-in is one self-contained HTML page, drawn in a sandboxed iframe (`allow-scripts` only: no same origin, no network) that talks [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) over postMessage, the same protocol an app's block uses in a claude-kit chat (`@btkulka/chat-blocks` has the spec's names). Two methods go beyond the spec, under `hostCapabilities.experimental["btkulka/plugin"]`:

- `btkulka/plugin/save` `{ data }`: data for the host to keep (Contacts lays it over the app's data on the contact).
- `btkulka/plugin/open` `{ path? }`: open the plug-in's app.

The page asks `ui/initialize`, the host answers with its theme (chat-blocks' `--ck-*` variables and the spec's standard ones), the page says `initialized`, and the host sends the slot's input as the tool input, again whenever it changes.

## The page's side

```ts
import { connect } from "@btkulka/benhaus-plugin/runtime";

const view = await connect<MyInput>({ name: "my-plugin" });
draw(view.input);
view.onInput(draw);               // the input changed
await view.save({ note: "hi" });  // the host keeps it
await view.open("/#/people/12");  // the app itself
```

`connect` puts the host's theme on the page and keeps the host told of the page's height. Build the page with `buildPlugin` (Node, esbuild: the app's own, which Vite brings):

```ts
import { buildPlugin } from "@btkulka/benhaus-plugin/build";
const html = await buildPlugin({ entry: "src/my-plugin/view.ts", css: ["src/my-plugin/view.css"], title: "My app" });
```

or by hand with `pluginPage({ body, script, style })`, whose script reaches the runtime as `window.BenhausPlugin`. Either way the page gets chat-blocks' `page.css` and this package's `plugin.css` (`.bp-btn`, `.bp-field`, `.bp-muted`, `.bp-faint`, `.bp-row`), drawn with the host's variables.

## The host's side

```ts
import { attachPlugin, pluginFrameHtml, PLUGIN_SANDBOX } from "@btkulka/benhaus-plugin";

iframe.sandbox.value = PLUGIN_SANDBOX;
iframe.srcdoc = pluginFrameHtml(html);   // the page under a policy that reaches nothing
const host = attachPlugin(iframe, { input, context: () => ({ theme: "dark", styles: { variables } }), onSave, onOpen, onHeight });
host.setInput(next);
host.detach();
```

Framework-free; Benhäus's Contacts page (`pages/Contacts.tsx`'s `PluginFrame`) is the worked example. Key the iframe by what it shows, so a new contact is a new page and handshake.

`pageHash(html)` is a short stable hash of a page, so an app and the host agree on what's unchanged. `PluginManifest` is a plug-in as an app hands it over (`app`, `slot`, `title`, `html`).

## Used by

- Benhäus (the host: `main/plugins.ts` keeps them, `pages/Contacts.tsx` draws them).
- `@btkulka/contacts-plugin`, and through it Habit Tracker's Contacts plug-in.
