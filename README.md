# Packages

The home for Ben's shared packages: code more than one app uses, kept in one place instead of copied between repos. Benhäus lists everything here in BPM (Benhäus Package Manager), with who depends on each package; Claude sees the same through the `benhaus` MCP server (`list_packages`, and `search_code` to find code that should move here).

| Package | What it is | Used by |
|---|---|---|
| [`comfy-client`](comfy-client) (`@datrapscallion/comfy-client`) | ComfyUI client: queue, workflows, ControlNet conditioning, cutouts; `/server` finds, launches, supervises (capped restarts, PID file, log tee), health-checks and restarts a ComfyUI install | orson, starfall |
| [`lora-train`](lora-train) | Image/style LoRA training engine | orson, nhi-album-art-gen |
| [`runpod-client`](runpod-client) (`@btkulka/runpod-client`) | Rent a GPU by the minute on RunPod: the REST API v2 (GPU catalog with prices; pods: create, logs, run a command, terminate) and a guarded rental (a plan and worst-case cost before spending, a budget, a hard deadline kept by a detached watchdog, a sweep for strays) and Benhäus credential adapter (`runpod/shared`); `btkulka-runpod` to look and clean up | tome, trellis-client |
| [`trellis-client`](trellis-client) (`@btkulka/trellis-client`) | TRELLIS.2 image-to-3D through a dedicated ComfyUI: the weights, the server guarded for a small machine (one at a time, a free-memory floor, half the cores, low priority), one model from an image or a text prompt (ComfyUI's own template turned into an API prompt) to a vertex-painted GLB, and the GLB read into OBJ files split by colour for TouchDesigner, Blender or a game; `btkulka-trellis` from a terminal | notion-tome-adventures, (toejam, next) |
| [`meshy-client`](meshy-client) (`@btkulka/meshy-client`) | The Meshy 3D API: image to 3D (a local image sent as a data URI, polled with backoff, the GLB and texture maps downloaded), the balance, a credit table per model and texture, and Benhäus credential adapter (`meshy`); `meshy-3d` turns concept images or a jobs file into `<name>.glb` files with a `.meta.json` each and a `meshy-<stamp>.json` run record (plan and credits first, `--yes` to spend) | (toejam, next) |
| [`blender-kit`](blender-kit) (`@btkulka/blender-kit`) | Blender, headless: find the install to use (env override, else the newest one that starts; D:/blender 4.1 skipped), run a Python script and read its `BLENDER_KIT_RESULT` lines (timeouts, AbortSignal), and bundled operations for Meshy models: look sheets, web copies (decimated, re-baked), isometric sprite renders with an anchor, a turning part split into its own node, hand tools laid out for a grip; plus merging Meshy animation GLBs into a rigged GLB by bone name (in place, cross-rig), no Blender needed. `blender-kit` from a terminal | starfall |
| [`lore-core`](lore-core) (`@datrapscallion/lore-core`) | LanceDB knowledge store for game lore | orson |
| [`mcp-kit`](mcp-kit) | MCP server plumbing: results, stdio and HTTP serving, parent watchdog, stdio↔HTTP bridge; one SDK and zod for every app | album-choice-ranker, clipdrift, fridge-planner, gallery, jobhunt, lemonsqueezy-mcp, nhi-dash, orson, starfall |
| [`sqlite-store`](sqlite-store) | SQLite open with pragmas, migrations, transactions, JSON and settings helpers, for better-sqlite3 or node:sqlite passed in by the app | ableton-extensions-store, clipdrift, data-sync, fridge-planner, habit-tracker, honeycomber, image-library, jobhunt, nhi-dash, norf-hampton, orange-friction, orson, starfall, the-and-digital |
| [`image-library`](image-library) | A library of images on disk in one SQLite file: nested virtual collections, tags and picks, search (words, tags, model, dates), watched folders that file new images by themselves, gemini-image's prompt and cost sidecars, moving and renaming files with their sidecars, the Benhäus panel's carousel lines and pick messages; thumbnails through Electron's nativeImage; node:sqlite handed in | benhaus (the Gallery page), gallery (its MCP server) |
| [`data-sync`](data-sync) | An app's SQLite data on every machine without a server: look on the tailnet for the app already serving and pass this machine's port through to it, else pull the newest snapshot from the Syncthing folder and serve, pushing a snapshot after each change; both changed means backed up and held for Ben | benhaus, fridge-planner, habit-tracker, jobhunt, nhi-dash |
| [`app-server`](app-server) | The one-process server Ben's web apps share: the API and the page on one port, Vite inside it in dev or `dist/` in production, a second `npm run dev` attaching to the running copy, a router with JSON helpers, a cross-site write guard, a file log, and listening on this machine and Tailscale only (phones come in through Benhäus's remote); `/client` is the browser side (`createApiClient` on http-kit), and `defineAppConfig` the config and log every app repeats | album-choice-ranker, fridge-planner, habit-tracker |
| [`ui-kit`](ui-kit) | The controls Ben's web apps share, in React and themed by `--ui-*` CSS variables: buttons (busy, two-tap confirm), checks that draw themselves, switches, a segmented control with a sliding thumb, tiles, chips, tag input, a press-and-hold stepper, token-completing and growing fields, a date strip, sheets that follow a drag (focus kept, keyboard-aware), context menus by long press, right-click or the menu key, swipeable rows, lists that fold and re-sort smoothly, toasts with Undo, a tab bar with a gliding pill, a page header with a slim sticky bar, an icon picker; motion that settles and never bounces, Safari-safe | album-choice-ranker, fridge-planner |
| [`remote-access`](remote-access) | Who may sign in to a remote and what each may do: the owner's key, guests with keys of their own and the tools they may use, cookie sessions kept as hashes, and the policy checks (calls, settings, events, ports, notices) | benhaus (Settings › People) |
| [`electron-kit`](electron-kit) | Electron main and preload scaffolding: typed IPC, single instance, window state, tray, window controls, safe external links, and a web host that serves the app as a web app (its page and IPC over HTTP, for a Benhäus tab) | art-student, candybar-manager, clipdrift, norf-hampton, orange-friction, orson |
| [`proc-kit`](proc-kit) | Process and dev tooling: port owners, free a port, kill a tree, detached spawn, wait for port or HTTP, Electron env, PATH lookup | album-choice-ranker, app-server, candybar-manager, clipdrift, honeycomber, letterfold, llm-kit, media-kit, norf-hampton, orange-friction, orson, reddit-search-lists, runpod-client, starfall, trellis-client |
| [`llm-kit`](llm-kit) | LLM transport: `claude` CLI runs, OpenAI-compatible and Ollama chat, JSON from model output; the Anthropic Messages API (`/anthropic`, browser- and Worker-safe, retries with Retry-After) | fridge-planner, honeycomber, orson, starfall |
| [`media-kit`](media-kit) | ffmpeg, ffprobe and yt-dlp: find, run with progress, probe, convert, loudness | candybar-manager, clipdrift, image-library, orson, starfall |
| [`elevenlabs-client`](elevenlabs-client) | ElevenLabs TTS, sound generation and voices, with retries | orson, starfall |
| [`spotify-client`](spotify-client) | Spotify client-credentials API client; browser-safe | album-choice-ranker, candybar-manager, nhi-dash |
| [`soundcloud-client`](soundcloud-client) | SoundCloud API client, OAuth and public | candybar-manager, nhi-dash |
| [`benhaus-client`](benhaus-client) | Call Benhäus from a local app: its Google sign-ins (Gmail search, threads, replies; calendar events, free/busy included) and notifications, found through `~/.benhaus/mcp.json` | battlemap-bot, fridge-planner, gallery, gemini-client, habit-tracker, honeycomber, jobhunt, meshy-client, nhi-dash, orange-friction, runpod-client, starfall |
| [`http-kit`](http-kit) | The fetch plumbing under the API clients: timeouts, retries with Retry-After, a typed HttpError; browser-safe | album-choice-ranker, app-server, benhaus, dx-client, fridge-planner, gemini-client, github-client, habit-tracker, meshy-client, notion-client, resend-client, runpod-client, twilio-client |
| [`notion-client`](notion-client) | Notion API client: the integration's workspace, search, pages, databases and rows, blocks as text, page writes, ids from notion.so addresses; browser-safe | benhaus (Settings › Accounts › Notion, `notion` action=search/read) |
| [`resend-client`](resend-client) | Resend API client: emails (Idempotency-Key, batches of 100), domains, global contacts with an upsert by email, segments and their members, broadcasts as drafts sent on call; merge tags, the unsubscribe link and a throttle; browser-safe | (nhi-dash, next) |
| [`twilio-client`](twilio-client) | Twilio API client: texts (send from a number or a Messaging Service, a page or several, what came in to a number since an instant, every text with one number), calls, the account, and the webhook signature (made and checked, synchronously); a typed TwilioError with Twilio's code (21610: they texted STOP), a send retried only on a 429, and Benhäus credential adapter (`twilio`); browser-safe | honeycomber, orange-friction |
| [`github-client`](github-client) | GitHub REST client: who the token is, issue and pull request search and counts (`review-requested:@me` and the rest), notifications and the unread count (the Link header's last page, If-Modified-Since), any other call, the github.com addresses for the same lists; rate limits thrown with when to come back, SSO-hidden orgs named, GitHub Enterprise through baseUrl, a typed GitHubError, and Benhäus credential adapter (`github`); browser-safe | (atlassian-hub, next) |
| [`dx-client`](dx-client) | DX Web API (getdx.com) client: who the token is with their team, teams (list, one, by members), snapshots (list, the newest completed) and a snapshot's DXI score with its drivers and benchmarks, any other method by name; `ok: false` treated as a failure even with a 200, a typed DxError with DX's code, and Benhäus credential adapter (`dx`); browser-safe | (atlassian-hub, next) |
| [`jira-client`](jira-client) | Jira Cloud REST v3 client: who you are, issue counts by JQL (approximate-count) and searches (search/jql, paged by token), any other call, links into the issue search and an issue; scoped tokens sent through the api.atlassian.com gateway by themselves (the site's cloudId looked up once), a typed JiraError with Jira's errorMessages, and Benhäus credential adapter (`jira`); browser-safe | (atlassian-hub, next) |
| [`bitbucket-client`](bitbucket-client) | Bitbucket Cloud REST 2.0 client: who you are, repositories, pull requests, the ones you opened across a workspace, and your review queue (open pull requests you review across your recently updated repos, the ones still waiting on you, a few repos at a time, the repo list kept 30 minutes); API tokens with the account email, a typed BitbucketError, and Benhäus credential adapter (`bitbucket`); browser-safe | (atlassian-hub, next) |
| [`gemini-client`](gemini-client) | Gemini API (Google AI Studio) client and Benhäus credential adapter: models, video with Gemini Omni Flash (start, wait, download the MP4; Veo left the Gemini API in Oct 2026), a per-second price table; browser-safe, plus the `gemini-video` CLI (prompt or jobs file to `<name>.mp4`, estimate first, `--yes` to spend) | (toejam, next) |
| [`ableton-als`](ableton-als) | Read Ableton Live sets: header, file references, missing samples | ableton-extensions-store, candybar-manager |
| [`chat-blocks`](chat-blocks) (`@btkulka/chat-blocks`) | Embedded chat blocks: what Claude puts in a conversation for Ben to answer (pick images, one carousel or grouped and sent at once; choose; confirm; a form; AskUserQuestion), as one spec, one answer and one frame (`frame.css`). The answer is checked and said in words, and goes back to Claude as JSON that a transcript reads again. Apps serve their own block pages as MCP Apps `ui://` resources, with a bridge (`connect`, `answer`, `image`) and a page maker that inlines it | claude-kit (`await_feedback`), benhaus, (gallery, next) |
| [`claude-kit`](claude-kit) | Claude Code chats in any app, the way the Benhäus panel has them: standing Agent SDK sessions per chat (asks, modes, models, images, past chats, the app's own MCP server), over Electron IPC or HTTP, with a corner button, drawer, panel and chat page in React or a `<claude-widget>` element for pages without React | benhaus, fridge-planner, nhi-dash, orange-friction |
| [`ai-usage`](ai-usage) (`@btkulka/ai-usage`) | AI usage by project, priced: transcript lines and claude.ai exports (chats, and Projects as hints) into tokens, API list prices, billing periods, splits, each period's flat fee shared out by usage, an owed ledger; browser-safe. Also builds the portable ai-usage skill (`npm run skill`) for FM's Skill Store | benhaus (the AI Usage page) |
| [`scaffold`](scaffold) | A new app of Ben's, planned, written and handed to Claude Code: the plan and its questions, the files per kind (Electron, web, service, CLI, MCP, bot, package), a placeholder icon, the brief; `btkulka-scaffold` from a terminal | benhaus (the New app screen) |
| [`day-kit`](day-kit) (`@btkulka/day-kit`) | Calendar days (YYYY-MM-DD) with today read in an explicit zone: today and an instant’s day in a zone, wall time ↔ UTC (DST gaps and folds), day bounds, add and count days and months, week starts on any weekday, month starts and ends, ranges, parsing and short labels ("Today", "Tue", "Dec 17"); browser-safe | (benhaus, fridge-planner, habit-tracker, lift-planner, honeycomber, nhi-dashboard, job-searcher, album-choice-ranker, next) |
| [`audio-tags`](audio-tags) (`@btkulka/audio-tags`) | Audio tags by hand: ID3v2/v1, APE, RIFF INFO/bext/acid, AIFF chunks, FLAC/Ogg comments, M4A ilst read into entries and flat fields (BPM, key, remixer, artwork…); tagged WAV/AIFF/MP3/FLAC copies or in-place writes via temp-and-rename; format sniffing, header probes, image size, AIFC repair and byte-swap check, an audio walk; Node, no deps | (nhi-dashboard, next) |
| [`browser-kit`](browser-kit) (`@btkulka/browser-kit`) | Drive a signed-in automation Chrome: find it, launch it with a DevTools port on a profile per site or find the running one, quit it cleanly, a small DevTools client (tabs, waiting for the load, a page’s JSON answers, real clicks, fetches inside the page), the app’s own Playwright launched or attached over CDP with one shared window per profile, and a DevTools endpoint served from an Electron app’s own pages (`/endpoint`) | (benhaus, nhi-dashboard, next) |
| [`civitai-client`](civitai-client) (`@btkulka/civitai-client`) | Civitai REST API: search, models, versions by id or SHA256, images, articles, token check; a download checked by SHA256 with the token kept on Civitai’s hosts (`/node`); the LoRA strength harvest and starfall’s metadata parsers; Benhäus credential adapter (`civitai/orson`) | (orson, starfall, next) |
| [`qr`](qr) (`@btkulka/qr`) | Dependency-free QR encoder (byte mode, v1–40, L/M/Q/H) with SVG, data-URL, canvas, PNG and terminal output; browser-safe, plus a plain-script `QR` global (`/global`) for pages that can’t load modules | (benhaus, toejam, next) |
| [`fs-kit`](fs-kit) (`@btkulka/fs-kit`) | Atomic text/JSON writes (fsync, rename retried on Windows EPERM), mtime-cached reads, damaged JSON moved aside and reported, a log line splitter, `mapLimit` and a pool | (benhaus, reddit-search-lists, next) |
| [`todoist-client`](todoist-client) (`@btkulka/todoist-client`) | Todoist API v1: Sync (token, commands, temp ids), Quick Add, productivity stats, comments; an in-memory copy by sync token, due/priority/restore helpers, typed errors, Benhäus credential adapter (`todoist`); browser-safe | (benhaus, next) |
| [`syncthing-kit`](syncthing-kit) (`@btkulka/syncthing-kit`) | Syncthing set up for data-sync: find, install (winget/Homebrew), start; a REST config client; locked to the tailnet IP, GUI password, versioned folder, peers paired at their tailnet address | (benhaus, next) |
| [`map-engine`](map-engine) (`@btkulka/map-engine`) | One map engine for the 3D map apps: where things go and how they move, while each app keeps how they look; pure, seeded and renderer-free core (path networks, stairs, bridges, walkways), plus seeded randomness (`mulberry32`, `fnv1a`, `createRng`, picks) and grid A* | starfall, tome |
| [`model-viewer`](model-viewer) (`@btkulka/model-viewer`) | A three.js viewer for .glb/.gltf/.obj and OBJ part sets from disk: turntable, lit and unlit shading, wireframe, thumbnails from one shared renderer; files read through a function the app hands in; ESM, plus a self-contained `window.ModelView` script | benhaus, gallery |

## Using a package from an app

```json
"dependencies": { "@datrapscallion/comfy-client": "file:../packages/comfy-client" }
```

Paths are relative to the app's folder, so an app one level deeper (like `nhi/nhi-album-art-gen`) uses `file:../../packages/<folder>`. npm links the folder; the app imports what the package builds into `dist/`.

## Working here

- `npm install` here installs every package's dependencies (npm workspaces: every folder with a package.json is one).
- `npm run build` builds them all; `npm run typecheck` checks them all. Build after changing a package: apps load its `dist/`, which isn't committed.
- A new package is a new folder: `package.json` (name `@btkulka/<name>`; comfy-client and lore-core predate this and keep `@datrapscallion`, `"type": "module"`, `exports` pointing into `dist/`, `build` and `typecheck` scripts), `tsconfig.json`, `src/`. It shows up in BPM on its own.
- New packages build both ESM and CommonJS, because several apps (clipdrift, candybar-manager, nhi-dashboard) are CommonJS. See "Dual build" below.
- A linked package resolves its own dependencies from `packages/node_modules`, never from the app. So anything native or app-chosen (`better-sqlite3`, `electron`, `ffmpeg-static`, `sharp`) is passed in by the app, or is an optional peer the package never imports itself.
- Run `npm install` here one at a time: take the lock with `mkdir .npm-lock` (retry until it succeeds), install, then remove `.npm-lock`.

## Dual build

`package.json`:

```json
"type": "module",
"main": "./dist/cjs/index.js",
"types": "./dist/esm/index.d.ts",
"exports": {
  ".": {
    "types": "./dist/esm/index.d.ts",
    "import": "./dist/esm/index.js",
    "require": "./dist/cjs/index.js"
  }
},
"files": ["dist"],
"scripts": {
  "build": "tsc -p tsconfig.json && tsc -p tsconfig.cjs.json && node ../scripts/cjs-marker.mjs",
  "typecheck": "tsc -p tsconfig.json --noEmit",
  "test": "npm run build && node --test \"dist/esm/**/*.test.js\""
}
```

`tsconfig.json` is the ESM build (`module`/`moduleResolution` `NodeNext`, `outDir` `dist/esm`, `rootDir` `src`, `strict`, `declaration`, `declarationMap`, `sourceMap`, `lib` `["ES2022"]`, `types` `["node"]`). `tsconfig.cjs.json` extends it with `module` `CommonJS`, `moduleResolution` `Node10`, `outDir` `dist/cjs`, no declarations, and excludes `src/**/*.test.ts`. `scripts/cjs-marker.mjs` writes `dist/cjs/package.json` so Node reads that folder as CommonJS.

Source imports use `.js` extensions (`./thing.js`). Don't use `import.meta` or top-level `await`: neither compiles to CommonJS. Tests are `src/**/*.test.ts` on `node:test`.
- When code moves into a package, delete the copies it replaces in the same change, so there's one version.
- Keep packages free of app-specific paths, settings and secrets: the app passes them in.
