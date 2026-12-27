# @btkulka/claude-kit

Claude Code chats in any of Ben's apps, the way the Benhäus panel has them. Each chat is a standing Claude Code session (Agent SDK) with Ben's own sign-in, settings, CLAUDE.md files, skills and MCP servers, plus the app's own MCP server, so the chat can act on the app. You get:

- **asks**: Allow, Always allow or Deny, before edits and commands
- **modes and models**, with a divider in the conversation where the model changed (a `model` row, from the replies' own model, so it holds when a chat is read back)
- **replies' markdown**: headings, lists (nested, task lists), quotes, rules, tables, code with Copy, bold, italics, strikethrough, links, and `html` / `svg` code blocks drawn live in a sandboxed frame with no scripts (Code and Copy on each). Each reply's `</>` button shows it as written; `ui.plainText` shows every reply that way
- **images** pasted, dropped, returned by tools or shown in replies, with a lightbox
- **photos from a webcam**: with a camera plugged in, the composer's camera button opens its live picture, Take photo, then Retake or Attach
- **carousels to pick from**: two or more images in a row in a reply
- **blocks**: Claude asks with `await_feedback` (pick images, one carousel or grouped; choose; confirm; a form; an app's own page) or AskUserQuestion, and waits for the answer ([chat-blocks](../chat-blocks))
- **the page's context**: what's on screen, as chips over the box that go with the next message (and wait until it changes once Claude has it); the person can leave one out
- **voice**: a mic in the box for dictation, a hands-free voice mode (say something, hear the reply, carry on), and Read aloud on every reply. Hearing and speaking run on this machine, free: whisper.cpp and Piper (`@btkulka/claude-kit/voice`)
- **several chats** as chips
- **Past chats**: picks up any conversation Claude Code kept, the app's own or a terminal's
- **Continue in terminal**
- **conversations read back** from the transcripts after a restart

It was lifted out of Benhäus (`src/main/claude.ts`, `shell/ClaudePanel.tsx`), and Benhäus runs on it too.

| Import | Runs in | What's in it |
|---|---|---|
| `@btkulka/claude-kit` | anywhere | Types, the change protocol (`applyChat`, `applyChats`, `applyStream`, `diffItems`), `MODES`, `chatWord`, `chatsWord`, `modelName`. |
| `@btkulka/claude-kit/host` | Node | `ChatHost`: the chats and their sessions. Also `ImageStore` and `transcriptTail`. |
| `@btkulka/claude-kit/voice` | Node | `localVoice()`: the host's voice, local and free: `whisperCpp()` hears, `piper()` speaks. `voiceDir()`, `bestModel()`, `piperVoice()`. |
| `@btkulka/claude-kit/electron/main` | Electron main | `attachIpc(host, …)` puts the host on IPC. `nativeImageTools(nativeImage)` gives thumbnails and downscaling. |
| `@btkulka/claude-kit/electron/preload` | preload | `claudeBridge(ipcRenderer)`: the IPC as a `ClaudeTransport`, to expose to the page. |
| `@btkulka/claude-kit/http` | Node server | `httpHandler(host)`: RPC, Server-Sent Events, images, and the element's files under `/claude`. |
| `@btkulka/claude-kit/client` | browser | `httpTransport("/claude")` and `createClaudeStore(transport)`. |
| `@btkulka/claude-kit/react` | browser, React 18+ | `ClaudeProvider` and `ClaudeWidget` (corner button + drawer), or the separate pieces: `ClaudeFab`, `ClaudeDrawer`, `ClaudePanel`, `ClaudeChat`, `ChatView`, `askClaude()`. |
| `@btkulka/claude-kit/styles.css` | browser | The look (Benhäus's night theme, a light one under `prefers-color-scheme`), all `--ck-*` variables. |
| `@btkulka/claude-kit/element` | browser, no React needed | `<claude-widget>`: the widget with React bundled inside, in a shadow root. `httpHandler` serves it at `/claude/element.js`. |

**The Agent SDK is the app's.** `@anthropic-ai/claude-agent-sdk` carries a ~280 MB Claude Code binary per platform, so this package never installs it. Instead the app adds it (`npm i @anthropic-ai/claude-agent-sdk`) and passes it in: `sdk: () => import("@anthropic-ai/claude-agent-sdk")`.

## The host

```ts
import { ChatHost } from "@btkulka/claude-kit/host";

const host = new ChatHost({
  sdk: () => import("@anthropic-ai/claude-agent-sdk"),
  dataDir: join(app.getPath("userData")),          // claude-chats.json and chat-images/ go here
  app: "orange-friction/0.1.0",                    // Claude Code's client id
  folder: "D:/source/clients/orange-friction",             // where new chats work: usually the app's repo
  systemPrompt: "You're the Claude drawer in Orange Friction, Ben's hub for … Its MCP tools (orange-friction) read and change what's on screen.",
  mcpServers: { "orange-friction": { type: "http", url: "http://127.0.0.1:4410/mcp" } },
});
```

Options worth knowing:

- **`mode`, `model`** set new chats' defaults: a value, or a function read each time. Leave them out and new chats take whatever was last picked in a chat, saved with the chats. The mode then starts at `"default"`, which asks before edits and commands.
- **`mcpServers`** go beside Ben's own servers, which come in through his settings. They can be stdio (`{ command, args }`), HTTP (`{ type: "http", url }`), or an in-process SDK server from the Agent SDK's `createSdkMcpServer`.
- **`queryOptions(chat)`** passes anything else to `query()`: `allowedTools`, `settingSources`, `hooks`.
- **`pastChats`**: `"folder"` (the default) lists only the app folder's conversations, `"all"` lists every one on the machine.
- **`imageTools`** scales images for thumbnails and for sends over Claude's limit. Without it, thumbnails are the whole image and an oversize send is refused.
- **`notify(notice, chat, count)`**: an ask, or a finished reply, while nobody's looking. Undefined means clear that chat's notices.
- **`openTerminal(folder, command)`**: Continue in terminal. The default opens PowerShell on Windows and Terminal on a Mac.
- **`held()`**: chats open elsewhere, like a tab of their own, so a blank one isn't dropped as spare.
- **Limits, for chats other people use** (a guest on a phone, through Benhäus). The host enforces each one whatever a screen sends, and the screens offer only what's allowed (`ChatsState.limits`):
  - `modes: ["acceptEdits", "plan", "default"]` sets which modes a chat may be in. Another is refused, and a chat saved in one starts in the first. Bypass is only possible when it's listed (`allowDangerouslySkipPermissions` follows).
  - `pastChats: "none"` turns off Past chats: none listed, none picked up.
  - `terminal: false` turns off Continue in terminal.
  - `lockFolder: true` keeps every chat in `folder`: a screen can't start one anywhere else.
  - `verbosity: "conversational"` shows only what's said, both ways, and error notes: no tool rows. While Claude works, one plain line says what it's doing ("Making the change…", "Checking it works…"). The default `"full"` shows every tool row with its output.
  - `intro` replaces the empty chat's line ("with your skills, CLAUDE.md files and MCP servers"), which isn't true of a host that leaves them out.

  None of this keeps out Ben's settings and MCP servers. For that, pass `queryOptions: () => ({ settingSources: ["project"], extraArgs: { "strict-mcp-config": null } })`, and add PreToolUse `hooks` for which commands and paths are allowed.
- **`augment(text, chat, { context })`**: the app's own context for a message, from its words, sent to Claude ahead of them in the context tag, out of sight. Benhäus uses it for @ tags: it names the apps a message tags and tells Claude to load their context. It can be async, and it can return more than words: `{ text, label, images, files }` (a screenshot of the page, a record's file). Its images go after the person's, its files are listed as paths, and neither shows as the person's; `label` is a tag under the message ("From the app" without one; plain words alone get none). `context` is what the page sent (below). An augment that throws, or takes longer than **`augmentMs`** (5 s), is left out with a note, and the message goes. Messages sent while one waits on its augment wait behind it, so they reach Claude in order.
- **`nameChat(text)`**: a few words for what a chat is about, from its first message (Benhäus asks Haiku). Until it answers, and if it throws or gives nothing, the chat is called by that message's first line. A name the person gives stands, and a message of 24 characters or fewer is its own name.
- **`voice`**: speech to text for the screens' mic, and optionally a voice to read replies aloud: `{ transcribe(audio, { chat }), speak?(text, { chat }), warm?(), dispose?() }`. `localVoice()` is a ready one (below). Without `speak`, the screens read replies with the browser's voices. `host.end()` calls `dispose`.
- **`contextTag`** (`"app-context"`), **`fromTag`** (`"sent-from"`), **`person`** (`"The user"`), **`folderHint`**, **`file`**, **`legacyFile`**, **`env`**, **`unseenMs`**, **`idleMs`**.

Methods match what the screens call: `state`, `start`, `seen`, `send`, `stop`, `newChat`, `select`, `close`, `answer`, `terminal`, `configure`, `past`, `load`, `image`. There are also `on(listener)`, plus `letIdleGo(all)`, `defaultsChanged(patch)`, `restartStopped()`, `dropSessions()`, `end()` and `dispose()`. Call `host.end()` when the app quits.

`host.newChat({ text, context, about, title, folder, model })` is the app's own "Ask Claude about this". `context` goes to Claude ahead of the first message without being shown, and `about` names what the chat is about.

`host.send(text, chat, images, files, from)` and `newChat({ from })` say where a message was sent from, as the app names it (`"desk · Zagreus"`, `"phone · iPhone"`). Claude gets it as a line ahead of the words (`<sent-from>phone · iPhone</sent-from>`), the row shows it as a small tag under the message, and it's read back off the transcript when the chat is picked up again. Left out, nothing changes. The screens never pass it; the app's main side does, since it knows who's calling.

## Electron

```ts
// main
import { attachIpc, nativeImageTools } from "@btkulka/claude-kit/electron/main";
const host = new ChatHost({ …, imageTools: nativeImageTools(nativeImage) });
attachIpc(host, { ipcMain, BrowserWindow, dialog, app });   // dialog + app: Download uses a Save dialog
app.on("before-quit", () => host.end());

// preload
import { claudeBridge } from "@btkulka/claude-kit/electron/preload";
contextBridge.exposeInMainWorld("claude", claudeBridge(ipcRenderer, { saveDialog: true }));

// renderer
import { ClaudeProvider, ClaudeWidget } from "@btkulka/claude-kit/react";
import "@btkulka/claude-kit/styles.css";
<ClaudeProvider transport={window.claude}><App /><ClaudeWidget hotkey="ctrl+shift+k" /></ClaudeProvider>
```

The renderer's type for `window.claude` is `ClaudeTransport` (from the root). Electron's own `ipcMain`, `ipcRenderer`, `BrowserWindow`, `dialog`, `app` and `nativeImage` fit without casts; `src/electron/electron-compat.test.ts` checks that against Electron 41.

**electron-kit's web host** (the app in a Benhäus tab or a browser) carries IPC as JSON over HTTP. The kit takes JSON's quirks in stride: a left-out argument that arrives as `null` counts as left out, and image bytes that arrive as `{type: "Buffer", data}` are read back as bytes. Wire three things:

- Register through the recorded `ipcMain`, so the host can dispatch a page's calls: `attachIpc(host, { ipcMain: recordIpc(ipcMain), … })`. electron-kit's `RecordingIpcMain` has no `removeHandler` yet, so either wrap it with a no-op one or don't call attachIpc's undo.
- Send events through electron-kit's `broadcast`, which also reaches the pages it serves: `send: (channel, payload) => broadcast(BrowserWindow, channel, payload)`.
- Only offer the Save dialog in the real window: `claudeBridge(ipcRenderer, { saveDialog: process.versions.electron !== "web" })`.

**The page's CSP** has to allow `img-src blob:`, because thumbnails and the lightbox draw from object URLs. A dark-only app sets `data-ck-theme="dark"` on `<html>`, so the drawer doesn't turn light when Windows is in light mode.

**Bundling.** List the package in `devDependencies`, or add it to `externalizeDepsPlugin({ exclude: [...] })`, so electron-vite bundles it. A sandboxed preload can only `require("electron")`, so it has to bundle it. The main process must not bundle the Agent SDK: keep `@anthropic-ai/claude-agent-sdk` in `dependencies`, where electron-vite leaves it external.

## A server app (express)

```js
const { ChatHost } = require("@btkulka/claude-kit/host");
const { httpHandler } = require("@btkulka/claude-kit/http");
const host = new ChatHost({ sdk: () => import("@anthropic-ai/claude-agent-sdk"), dataDir, app: "nhi-dash/1.0.0", folder: __dirname, mcpServers: { … } });
app.use(httpHandler(host));          // everything under /claude
```

Then add this to the page layout:

```html
<script type="module" src="/claude/element.js"></script>
<claude-widget hotkey="ctrl+shift+k"></claude-widget>
```

The element takes these attributes: `base` (`/claude`), `variant` (`drawer` or `float`), `hotkey`, `title`, `theme` (`light` or `dark`; leave it out to follow the system's), and `width`. Any `--ck-*` variable the page sets on the element reaches the widget inside its shadow root, in a media query too. For example, `claude-widget { --ck-accent: #d4704a; }`, and `--ck-fab-bottom` / `--ck-fab-right` to lift the corner button above a tab bar, or `--ck-fab-display: none` to hide it (the app then opens the chat itself with `open()`). Inline on the element (its `style`), a change takes effect at once. Its methods are `open(options?)`, `close()` and `toggle()`. From any script, `window.dispatchEvent(new CustomEvent("claude-kit:open", { detail: { text, context, about } }))` opens it on a new chat.

**Who can reach it.** A chat runs Claude Code on this machine, so the handler only answers connections from this machine. The socket has to come from a loopback address, which matters for a server that also listens on its Tailscale address: a tunnel from another machine keeps `Host: localhost`. The `Host` header has to be localhost, 127.0.0.1 or ::1, which stops DNS rebinding. Pages from another origin (by `Origin` and `Sec-Fetch-Site`) and RPC that isn't JSON are turned away. To open it up on purpose, pass `allowRemote: true` with `allowHosts: ["zagreus.tailnet.ts.net"]`.

For React on the server-app side, use `httpTransport("/claude")` as the transport.

## React

```tsx
<ClaudeProvider transport={t} ui={{ openPath: (file, line) => …, emptyNote: "It stays up while the app runs." }}>
```

`ui` takes these overrides, all optional:

- `components`: the app's own `Button`, `Tooltip`, `Menu`, `SegmentedControl` and `SearchField`, with the built-ins' props
- `toast`, `openLink`, `openPath` (paths in replies become buttons), `openFolder` (Ctrl+click, Cmd+click or a middle click on a path shows it where files live; given this, bare `D:\…` paths in a reply are buttons too), `copy`

Files go with a message as images do: dropped, pasted or picked (the paperclip takes any kind). Images go to Claude as pictures; other files are listed on the message by path, and Claude reads them with its tools (PDFs, documents, code, folders). In Electron, pass `pathFor: (f) => webUtils.getPathForFile(f)` to `claudeBridge` so a dropped file goes by its path; in a browser (the phone) the bytes are uploaded and the host keeps them under `dataDir/chat-files` (50 MB each at most). `send(text, chat, images, files)` takes `{ path }` or `{ data, name, type }`.

A camera on the computer (a webcam) adds a camera button beside the paperclip, shown only while one is plugged in and never on a phone (whose file picker has its own camera); a page that can't reach cameras (plain http) doesn't show it either. It opens `CameraBox`: the live picture (not mirrored), Take photo, then Retake or Attach, which joins the message like a pasted image; with more than one camera the camera's name is a menu, and the one picked is remembered. The camera runs only while the box is open. In Electron nothing is needed while the app has no permission handler (Electron allows `media`); with one, allow `media` for video. `webcamStill()` takes one photo with nothing on screen, for an app's own tool (Benhäus's `screenshot source=webcam`).
- `phone`: a touch screen. The panel then has no chips: the header shows the chat's name with a ▾, which opens the chats as a list in the chat's place (New chat and Past chats over a row each, saying what it's doing, where and on what, with a × to close it), a dot by the ▾ saying another chat is working or waiting. The composer is one box: the words, then Attach, the mode as one chip (its menu says what each mode does) and a round Send, pressed without taking the focus so the keyboard stays up. Enter is a new line
- `signIn`: the chat offers Sign in when Claude Code is signed out
- `setMode` and `setModel`: route a pick somewhere else, like the app's settings
- `menu(items, chat, where)` and `onMenu`: add to or change the ⋯ menu
- `headerActions`
- `toolRow(item)`: draw a tool row the app's way (Benhäus's load_context is a card); undefined draws the kit's row. That's a mono line for most tools; Skill and Read are small cards instead (the skill's `/name` over its args; the file's name over its folder). A tool row carries `at`, when its result came back, live or read back from the transcript
- `rail(chat, where)`: a thin column at the chat's right edge, beside the conversation (Benhäus's apps whose context the chat has loaded); nothing, and the conversation has the width
- `jobIcons(job, chat)`: small icons on a background job's row for where it works. The host reads `ChatJob.paths` from the job's prompt (`task_started`) and its own tool calls (a subagent's `file_path`, `path`, `cwd`, commands); Benhäus draws the apps and packages they're in
- `mentions()`: what @ in the box offers to tag (`{ id, name, kind?, sub?, icon?, words?, tag?, typed? }`, Benhäus's apps and Todoist tasks). @ at the start or after a space opens a menu like the / one (arrows, Tab or Enter, Escape). A pick puts `@name ` (or `@tag `) in the message, and tagged names stand out in sent messages. `words` are what one is found by, strongest first, in place of its name and id (a task: its code, then its title; any code match ranks above every title match); `typed` ones wait until something's typed after the @. Matching is `react/mentions.ts`. What a tag does is up to the host's `augment`
- `headline` and `placeholder`: the empty chat's first line ("Ask anything, or ask for code.") and the box's placeholder ("Ask, or ask for code…")
- `showPath`, `relTime`, `errorText`, `title`, `emptyNote`, `machine`
- `portal`

**Images in a reply.** `![what it is](a path or an https address)` on a line of its own draws the image. Two or more image lines in a row (blank lines between them allowed) draw as one carousel instead: cards in a strip that scrolls sideways, each with its alt text, its place ("2 of 4") and **Pick**. A card opens the lightbox on that set alone, which has Pick too (Enter presses it). Picking sends an ordinary message from the person, `Picked 2 of 4: what it is (D:\renders\b.png)` (`pickText`), and the card shows as picked. That comes from the conversation, the latest message starting "Picked" that names one of its images (`picksIn`), so it holds through a redraw and a restart. Tell Claude in `systemPrompt` that several images in a row are a carousel and that the pick comes back that way.

Keep `ui` stable with `useMemo` or a module constant. Pass `store` to keep the chats in the app's own store; it needs `getState`, `subscribe` and `setPast`.

Vite apps link the package's `dist/`, which resolves `react` from `D:\source\packages\node_modules`. **Add `resolve: { dedupe: ["react", "react-dom"] }`** to the renderer's Vite config so there's one React.

**Background jobs** show above the box (`ChatState.jobs`): what Claude Code runs in the background, live from its task messages, and the session's scheduled ones (`kind: "scheduled"`: a ScheduleWakeup, a CronCreate, a /loop), which the host reads from the session's Stop hook (`session_crons`, after any Stop hooks the app passes in `queryOptions`). A scheduled job isn't running: its row has a calendar and when it next fires (`at`, from its cron expression in local time, `recurring`), it doesn't count as working anywhere, and the session is kept while one waits so it can fire.

**Blocks.** With an SDK that hosts in-process tools (`createSdkMcpServer`), each session gets `mcp__blocks__await_feedback` (allowed without asking) and AskUserQuestion is let through. Turn both off with `blocks: false`. The tool takes a [chat-blocks](../chat-blocks) spec (`kind`, `title`, `body`, `props`, `app`, `timeoutS`), checks it (a bad one goes back to Claude to fix), and holds the call until the person answers. The block is drawn on the call's own row: the CLI passes each call's tool-use id in the request's `_meta`. The answer comes from `reply(id, { value } | { text })` on any transport. A text-only message sent while a block waits answers it too, and doesn't appear as a message of its own. A message with images or files ends the block instead, as do Stop, the session going, the call being cancelled, or `timeoutS`. AskUserQuestion goes through `canUseTool`, which Claude Code calls for it even in bypass mode, and its answers go back as `updatedInput.answers`. Waiting blocks are `ChatState.blocks`. A tool row that is a block carries it (`ChatItem.block`) and reads its outcome back from the result, so a transcript shows every block answered or expired. The host adds a line to the system prompt (`blocksNote`, false to leave it out). An app page (a `ui://` kind with `app`) is read through the session with `appPage(chat, app, uri)` and drawn in a sandboxed iframe. Its `file()` reads through `file(chat, block, ref)` (the host's `blockFile`; over HTTP `GET /file?chat=…&block=…&ref=…`): only for an app block in that chat, waiting or on its row, and only a path its props name or a file in that path's folder or below it (a model's textures, a set's parts), up to 512 MB. The bytes reach the page handed over, not copied. A page that asks for fullscreen (`ui/request-display-mode`) goes over the whole window: its iframe sits in a `<dialog>` shown in place, shown modally instead (the top layer, clear of the panel's transforms), so nothing reloads; Esc or Back to the chat brings it back.

The screens draw blocks with `BlockFrame` and a component per kind. Built in: `pick` (on `CarouselView`, the carousel without the markdown's message), `choice`, `confirm`, `form`, `questions`, `tally` (steppers that repeat when held, with the change from last time), `when` (a calendar, then times) and `stats` (tiles with sparklines, bars, a calendar heatmap; shown, never waited on). An Other option draws with its own text box. Add your own with `registerBlock(kind, Component)`, which gets `{ block, live, answer }`. The frame's look is chat-blocks' `frame.css`, which `styles.css` carries.

**Skins.** `<ClaudeProvider theme={…}>` takes a `ClaudeTheme`, the app's own skin: `{ id, vars?, className?, scheme? }`. Every root the kit draws wears it, the portalled ones too (menus, the lightbox, the camera, toasts), which a rule on the app's wrapper can't reach: `vars` (any `--ck-*`) inline, `className` for the app's own rules (a backdrop, glass), `data-ck-skin="<id>"` to select it by, and `scheme` as `data-ck-theme`. The look lives in the app; the kit only carries it. Keep the theme stable (a module constant). A root the app builds by hand takes it with `skinProps(theme, "ck-root ck-…")`; `useSkin()` reads it. Benhäus's skin is `src/renderer/src/claudeSkin.ts` there.

**Theming.** Set any `--ck-*` variable on `.ck-root` (or deeper). The defaults are wrapped in `:where()`, so any rule wins. The main ones: `--ck-ink`, `--ck-ink-2`, `--ck-ink-3`, `--ck-surface`, `--ck-surface-2`, `--ck-surface-3`, `--ck-stroke`, `--ck-stroke-strong`, `--ck-selected`, `--ck-picked` (a carousel pick's outline and check), `--ck-accent`, `--ck-accent-ink`, `--ck-live`, `--ck-alert`, `--ck-font`, `--ck-mono`, `--ck-z`.

## The page's context

What's on screen goes to Claude with the person's message, out of sight, so "what's missing here?" means something. The page says what it shows, and the composer shows each part as a chip over the box:

```tsx
import { useClaudeContext } from "@btkulka/claude-kit/react";
useClaudeContext(release && { id: "release", label: `Release: ${release.title}`, text: describe(release) });
```

Outside a component, `setClaudeContext(part)` (it returns the removal) and `clearClaudeContext(id?)`; with the element, `el.setContext([parts])` or `window.dispatchEvent(new CustomEvent("claude-kit:context", { detail: [parts] }))`. A part is `{ id, label, text, always? }`: the same `id` replaces it.

A lit chip goes with the next message. After that it's dim with a check (Claude has it) and doesn't go again until its `text` changes, unless it's `always` (a short standing note). Pressing a lit chip leaves it out until it changes; pressing a dim one sends it again. What went is a tag under the message (`ChatItem.context`, its labels), read back from the transcript too.

It travels in the context tag with the app's `augment`, each part `<on-screen label="…">text</on-screen>` after a line saying it's what's on screen. Over the transports it's `send`'s fifth argument (`SentContext[]`); the host's own `send` takes it sixth, after `from`, which only the app's main side may say. A transport of an app's own (Benhäus's `window.benhaus.chat`) has to pass it through for the chips to mean anything.

## A message's menu

Right-click a message, or press and hold it on a touch screen: Copy message (a reply as Claude wrote it, its markdown), Copy selection when some of it is selected, Copy link on a link, Select text on a touch screen (where a hold no longer selects), and on a reply Read aloud and Show plain text. A picture in a message keeps its own menu. `messagemenu.tsx`, on `contextmenu.tsx`.

## Voice

Three things, all off until the host has a `voice` that transcribes (`ChatsState.voice`) and the page can reach a mic (localhost or https; Electron allows `media` unless the app has a permission handler, which then has to allow audio):

- **Dictate**: the mic in the box. Click, talk, click again (or hold it while you talk): the words land in the box at the caret, to look over and send. Enter finishes too, Esc throws it away.
- **Voice mode**: the button beside it. It listens; once the person pauses (about a second of quiet: `Vad` in `audio.ts`) what they said is transcribed and sent, with a `Voice` part (`VOICE_CONTEXT`) telling Claude it was spoken and its reply will be read aloud. Each reply is read as it lands, then it listens again. It doesn't listen while Claude works or speaks, so it never hears itself. An ask is read out and answered with yes or no; a waiting block is read out and answered in words. A band over the box says what it's doing, with Skip, Pause and End.
- **Read aloud**: a speaker at each reply's corner. Replies are read as `speakable()` says them: code, tables and drawings become a line saying they're in the chat, paths their file's name, links "a link".

On a desktop the mic and voice mode's button sit in the box, at its bottom right; on a phone, in the row under it.

The voice, on this machine and free: whisper.cpp hears, Piper speaks.

```ts
import { localVoice } from "@btkulka/claude-kit/voice";
new ChatHost({ …, voice: localVoice({ whisper: { prompt: "Benhäus, NHI, Night Drive" } }) });
```

`localVoice` offers only what's set up on the machine: without Piper the screens read replies with the browser's voices, and without whisper there's no mic. `{ whisper: false }` or `{ piper: false }` leaves one out; `whisperCpp()` and `piper()` are the two on their own.

`npm run voice:setup` in this folder (or `node node_modules/@btkulka/claude-kit/scripts/voice-setup.mjs`) puts both in `%LOCALAPPDATA%\claude-kit\voice` (`CLAUDE_KIT_VOICE_DIR` moves it), once per machine, keeping what's there (`--update` fetches the programs again): whisper.cpp's CUDA build and large-v3-turbo with an NVIDIA card, else its CPU build and small.en (`--cpu`, `--model base.en`); Piper's standalone build (no Python) and the en_US-lessac-medium voice (`--voice en_US-ryan-high`, any in [Piper's samples](https://rhasspy.github.io/piper-samples)). `--no-whisper` and `--no-piper` do one. On a Mac, `brew install whisper-cpp` puts whisper on the PATH. `whisperCpp` keeps a whisper-server up while it's used (its model loaded), started as a mic opens (`warmVoice`) and stopped after `idleMs` (10 minutes) or with the host, so a clip takes a fraction of a second on a GPU. `server: false` runs whisper-cli for each clip instead. `prompt` is words to expect (names, jargon: what it would otherwise spell as it sounds); `language` is `"en"` unless given.

`piper` keeps one Piper up while it's used (its voice loaded), each thing to say a line of JSON on its input, and stops it after `idleMs` (10 minutes) or with the host: a few sentences take a fifth of a second on the CPU. `voice` is a voice's name in `piper-voices` or its `.onnx`; `speed` (1.1) and `pause` (0.2 s after each sentence) set its pace; `speaker` picks one of a many-speaker voice's.

The screens send 16 kHz mono WAV (`speechWav`), so the host needs no ffmpeg. Over HTTP it's `POST /claude/transcribe?chat=…` with the audio as the body (`audio/*` only) and `POST /claude/speak` with `{ text, chat }`; over IPC, `claude:transcribe`, `claude:speak` and `claude:warmVoice`.

Replies are read by the host's `speak` (Piper's) when it has one, a few sentences at a time, the next made while one plays (the page's CSP then needs `media-src blob:`); else by the browser's voices (`speechSynthesis`: the system's, which on Windows are the old Microsoft David, Mark and Zira). `ui.voice` picks the browser's voice by name and its speed (`{ name, rate }`); a natural one in the page's language is the default. `ui.mic: false` (the element's `mic="off"`) leaves the mic out.

## Working on it

`npm run build` runs tsc for both builds, then `scripts/assets.mjs`, which copies the CSS and bundles the element with esbuild. `npm test` runs the patch tests, the carousel's rules (`src/react/picks.test.ts`), the markdown's (`src/react/markdown.test.ts`), the speech and audio helpers (`src/speech.test.ts`) and the local voice's (`src/voice/voice.test.ts`), plus host, block, context, voice and HTTP tests on a fake Agent SDK. `npm run typecheck` also checks the element.
