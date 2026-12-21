# @btkulka/app-server

The one-process server Ben's web apps share. An app's JSON API and its page answer on one port. In dev, Vite runs inside the same process in middleware mode, so hot reload works on that port. In production the built `dist/` is served. A second `npm run dev` attaches to the copy already running instead of fighting it. The app listens on this machine and its Tailscale address only, never the Wi-Fi. Phones come in through Benhäus's phone remote, which knows who each phone is and what it may open (Settings › People).

Gourmet Guru (`fridge-planner`) and habit-tracker run on it.

```ts
import react from "@vitejs/plugin-react";
import { appHosts, attachToRunning, fileLog, runningInstance, startApp } from "@btkulka/app-server";
import { serveOrAttach } from "@btkulka/data-sync";

const log = fileLog(LOG_PATH);
const hosts = appHosts(); // 127.0.0.1 and the Tailscale address

async function serve() {
  const db = openDb(DB_PATH);
  await startApp({
    name: "Gourmet Guru", version: VERSION, port: 4878, hosts,
    root: ROOT, distDir: DIST_DIR, prod: PROD, log,
    before: hello,                     // data-sync's /_data-sync/hello, answered first
    api: createApi(db),                // (req, res) => Promise<void>, for /api/*
    dev: PROD ? undefined : { vite: await import("vite"), plugins: [react()] },
    banner: `db: ${DB_PATH}`,
    onClose: () => db.close(),
  });
}

const running = await runningInstance({ name: "Gourmet Guru", port: 4878 });
if (running && running.pid !== process.pid) await attachToRunning({ name: "Gourmet Guru", port: 4878, logPath: LOG_PATH, instance: running });
await serveOrAttach({ app: "fridge-planner", port: 4878, host: hosts, serve, localRows: () => rows(db) });
```

## What's in it

- **`startApp(options)`** opens one server per address in `hosts`. It retries for a few seconds when a restart races the copy it replaces for the port. Requests run `before` (when it returns true the request is handled), then `api` for `/api/*`, then the page: Vite's middleware in dev, or `dist/` with an `index.html` fallback in production. Websocket upgrades on every address go to the first server, so Vite's hot reload works whichever address the browser used. SIGINT, SIGTERM and SIGBREAK (Ctrl+Break, which is how Benhäus stops a windowless server on Windows) close everything and call `onClose`. It returns `{ servers, hosts, close }`.
  - Vite is never imported by the package: the app hands in `await import("vite")` and its plugins. The config is given inline, so Vite never writes a temporary bundled config, which `tsx watch` would see as a change and restart on.
  - A Tailscale address that comes up after the app does is listened on too: Tailscale often starts after login, and something else may have held the address. A watcher checks once a minute whenever the hosts are `appHosts()`'s own (HOST unset), and says once per address when it can't get one.
- **HTTPS on the tailnet** (`https: "tailscale"`, opt-in): every address but loopback answers HTTPS as well as HTTP on the same port (`serveBoth`: a connection that opens with a TLS handshake is served HTTPS, anything else plain HTTP, so data-sync and old links keep working), with Tailscale's certificate for this machine's MagicDNS name, `https://<name>.<tailnet>.ts.net:<port>`. That gives a phone's page a secure context: a service worker (Gourmet Guru's page opens with the PC asleep), the microphone, wake lock. `tailnetCert()` asks `tailscale status` for the name and `tailscale cert` (to stdout, kept in memory only) for the certificate, at the first tailnet address, then daily, or every ten minutes while something's in the way; the reason is logged once ("HTTPS certificates aren't enabled for this tailnet": admin console › DNS › HTTPS Certificates, which puts the machines' names in the public certificate logs). Until then those addresses answer plain HTTP only. Vite is told to allow `.ts.net` hosts. `certDomain`, `certFailure`, `splitPem`, `certFor` and `serveBoth` are exported; Benhäus's phone remote has its own copy (remoteTls.ts) that can move onto these.
- **`appHosts()`** picks where to listen. With HOST unset it's `127.0.0.1` plus this machine's Tailscale IPv4 addresses (100.64.0.0/10). HOST `all` or `0.0.0.0` means every interface, `local` means loopback only, and a comma-separated list means exactly those addresses. `tailscaleAddresses()`, `lanAddresses()` and `hostsAreDefault()` are exported beside it.
- **`runningInstance` / `attachToRunning`.** The first asks the port's `/api/health` whether this app (by name) already answers there. The second attaches a second `npm run dev` to it: it tails the log file, watches health, and starts serving itself (by returning) if that copy goes away. Ctrl+C detaches and leaves the server up.
- **`app-server-dev <entry>` (`npm run dev`), in place of `tsx watch <entry>`.** Runs the server under tsx and restarts it when a file it loads changes, without derailing it. tsx watch kills the server on every change, and on Windows a kill is abrupt: no `onClose`, a job cut off halfway through writing. Here a change asks the server to restart. `startApp` answers by waiting until the app's `busy()` says nothing is running (a job's label while one is: `busy: () => currentJob()?.label ?? null`), then closes as it does on a signal and exits, and a fresh copy starts. While it waits the runner says so (`[dev] the restart waits for: Running every playlist`), and it never stops a server on the protocol for answering late (a long synchronous write). What's watched is what the server loads, found by module hooks: every file outside node_modules, linked packages' `dist/` included, so a package rebuild restarts it and a test, a script or the page's own code doesn't. A server that stops by itself is started again after a pause that grows to 30 s, or at once when a file changes. Ctrl+C, Ctrl+Break (how Benhäus stops it) and SIGTERM stop the server cleanly, and a server whose runner is killed outright closes itself. `superviseDev(options)` from `@btkulka/app-server/dev` is the same from code; `answerDevRunner` is the server's side, for a server not on `startApp`.
  - The page still reloads when the server restarts: Vite's client reloads after its socket comes back, and nothing turns that off. Keep what the user is in the middle of (unsaved edits, an open form) in sessionStorage so a reload brings it back.
- **HTTP helpers:**
  - `router()` with `add(method, pattern, handler)` and `handle(req, res)`, which resolves false when no route matched. Patterns are like `/api/items/:id`. A handler gets a `Ctx` (`req`, `res`, `params`, `query`, and `body()` to read the JSON body), and what it returns is sent as JSON.
  - `json(res, status, body)`, `readBody`, `readRaw`.
  - `idParam`, `str`, `num` read and check values.
  - `httpError(status, message)` throws a typed `HttpError`, which the router answers with that status.
- **`isCrossSiteWrite(req)`** is the guard for an API with no login. It's true for a write (anything but GET, HEAD and OPTIONS) whose Origin isn't the request's own host, so another web page can't change the app's data. A request with no Origin (curl, another machine's server) and reads pass.
- **`fileLog(path)`** logs to the console and appends to a file. Under `node --test` it writes nothing to the file, so tests never touch an app's real `data/`.
- **`distHandler(distDir)`** is the production page on its own: static files with an SPA fallback.
- **`defineAppConfig(options)`** is the `server/config.ts` every app repeats, from a few facts: `defineAppConfig({ root: new URL("..", import.meta.url), name: "Habit Tracker", id: "habit-tracker", port: 42248, envPrefix: "HABITS", dbFile: "habits.db" })`. It gives `root`, `name`, `id`, `port` (PORT overrides), `dbPath` (`<prefix>_DB` overrides; else `data/<dbFile>`), `dataDir`, `logPath` (`<id>.log` beside the database, or `logFile`), `backupDir` (`<data>/backups/daily`) and `backupKeep` (30), `distDir`, `prod` (`--prod` or NODE_ENV=production), `version` (package.json's), `scratch` (the database or the port was overridden), `sync` (`<prefix>_SYNC` 1 or 0 when set, else not scratch: a test copy never attaches or pushes), `flag(name, fallback = !scratch)` for the app's other switches (`flag("LOOPS")` reads `<prefix>_LOOPS`), `env(name)`, and `log`, the `fileLog` at `logPath` (made on first use, so `log.ts` is one line).

## The page's side: `@btkulka/app-server/client`

The client half has its own entry, browser-safe like http-kit under it: no `node:*` imports and nothing from the server half, so a Vite page imports it directly.

```ts
import { createApiClient, errorText } from "@btkulka/app-server/client";

const { call, takeChange } = createApiClient();
export const api = {
  kitchen: () => call<KitchenView>("GET", "/api/kitchen"),
  addItems: (text: string) => call<{ added: Item[] }>("POST", "/api/items", { text }),
  estimateShelf: (food: string) => call<{ shelf: ShelfLife }>("POST", `/api/shelf/${encodeURIComponent(food)}/estimate`, {}, 240_000),
  importExport: (file: File) => call<ImportSummary>("POST", "/api/import", undefined, { upload: { body: file, name: file.name } }),
};
```

- **`createApiClient(options)`** gives `call(method, path, body?, options | timeoutMs)` and `get`, `post`, `put`, `patch`, `del`. A body is sent as JSON; the JSON answer comes back (null when empty). Every attempt has a timeout (30s, 120s for an upload). A GET tries 4 times with backoff while nothing answers (the dev server restarting under `tsx watch`, a phone's Wi-Fi blinking); a write runs once, so it can never land twice. Options: `base` (a path prefix), `fetch`, `timeoutMs`, `getAttempts`, `baseDelayMs`, `headers`, `unreachableMessage` (said in place of http-kit's own when nothing answered: "Lift Planner's server isn't answering."), `onResponse`. A call's options: `timeoutMs`, `attempts`, `signal`, `headers`, `upload` (`{ body: Blob | ArrayBuffer | Uint8Array, type?, name? }`: the bytes as the body, `x-filename` with the name).
- **Errors** are an `HttpError` (re-exported) carrying the server's own `{ error }` message, with the status, the body and the URL; with no answer at all, kind `"network"`. `apiError(result, url)` builds them, `unreachable(e)` tells the no-answer case, `errorText(e)` is what a toast says.
- **`takeChange()`**: the change the latest write named in its `x-change-batch` and `x-change-label` headers (an undo log's batch and its line, "Logged Run"), once. ui-kit's `useAction({ takeUndo })` puts it behind its toast's Undo.

## Why loopback and Tailscale only

Listening on every interface put each app on the Wi-Fi with no sign-in, open to anyone on the network. Now the Wi-Fi way in is Benhäus's phone remote. It checks the phone's session and its person, then passes the app's port through, and a guest gets only the apps shared with them. The Tailscale address stays because data-sync's second machine reaches the app there, and Ben's own phone on the tailnet opens it directly. Anyone on the tailnet can reach these ports without Benhäus. If a guest joins the tailnet, limit their device in the Tailscale ACLs to the remote's port (4791).

Icon: `icon.svg` is two server slabs (one process, the API and the page) on the Benhäus app-icon plate, in the Utilities sky tint. It was designed on the Claude Design canvas https://claude.ai/artifact/DLLD8QgGK4ZGXBSV6pBVdH with the Benhäus design system. BPM draws it through `benhaus.config.json` (`logos` and the `libraries` row).

Tests: `npm test` (node:test on the built `dist/`).
