# @btkulka/browser-kit

Drive a signed-in automation Chrome from Node: find the installed Chrome, start it with a DevTools port on a profile of its own (or find the one already running), talk to it over a small DevTools client, and give the app's own Playwright a context on it. Also the other side: a DevTools endpoint an Electron app serves from its own pages (Benhäus's "Claude's browser").

ESM and CommonJS. Node 22 or newer (the client uses Node's built-in WebSocket; pass `WebSocket` to `connectCdp` on older Nodes). Playwright is never imported: the app passes its `chromium` in. Process work (PATH lookup, port waits, killing a tree) comes from `@btkulka/proc-kit`.

```json
"dependencies": { "@btkulka/browser-kit": "file:../packages/browser-kit" }
```

## Start or find the automation Chrome

```ts
import { ensureChrome, launchChrome, findChrome, closeChrome, profileInUse } from "@btkulka/browser-kit";

// The Chrome already answering on 9334, or a new one on the app's profile.
const { started, endpoint, devtools } = await ensureChrome({ userDataDir: "data/chrome-profile", port: 9334, urls: ["about:blank"] });

findChrome({ envVars: ["NHI_CHROME"] }); // an app's own env var first, then CHROME_PATH, the usual installs, PATH
await closeChrome(9334);                 // Browser.close (saves sign-ins), then kills the tree if it lingers
```

- `launchChrome` passes `--remote-debugging-port`, `--user-data-dir`, `--no-first-run`, `--no-default-browser-check`, `--new-window` (`chromeArgs` shows them), starts it detached, and waits up to 15 s for `/json/version`.
- Chrome won't open a profile another Chrome holds: it hands off and exits. `launchChrome` checks first (`profileInUse`: the SingletonLock link on macOS and Linux, the locked `lockfile` on Windows) and throws `ProfileInUseError`.
- Chrome 136+ refuses a debugging port on its default profile, so the automation Chrome always has its own `userDataDir`.

## The DevTools client

```ts
import { connectChrome, withTab, navigate, evaluate, waitForResponse, recordResponses, clickText, fetchInPage } from "@btkulka/browser-kit";

const { connection } = await connectChrome(9334); // throws when nothing answers there
const followers = await withTab(connection, async ({ session }) => {
  const answer = await waitForResponse(session, {
    match: (r) => r.url.includes("pathfinder"),
    read: (body) => JSON.parse(body)?.data?.artistUnion?.stats?.followers,
  });
  await navigate(session, "https://open.spotify.com/artist/…"); // waits for the load event
  return answer.result;
}, { background: true });
connection.close();
```

- `connectCdp(wsUrl)`: commands that resolve with their result (`CdpError` when Chrome answers with one), events (`on`, `once`), flat sessions so one connection drives any number of tabs. `discoverDevTools` / `waitForDevTools` read `/json/version` and never throw.
- `openTab`, `attachToTarget`, `listTargets`, `evaluate` (what the page throws comes back as an Error), `withTab` (closes the tab whatever happens).
- `recordResponses(session)`: every JSON answer the page's requests get back (URL, method, posted body, status, parsed body), and `headersFor(/pattern/)` for the headers the page's own app sent.
- `clickText(session, "Insights")`: real mouse events on the smallest visible control with that text (pickers ignore `.click()`); `clickAt` for a point.
- `fetchInPage(session, url, init)`: a fetch from inside the page with its cookies; the status comes back with the body.
- `parseJsonLoose`: strips `for (;;);` and `)]}'` prefixes, reads one-document-per-line answers.

Every helper takes a `CdpTransport` or a session, so a test can pass a fake that answers `send` and calls its listeners.

## Playwright, passed in

```ts
import { chromium } from "playwright";
import { openSiteBrowser, SharedContexts, launchPersistent } from "@btkulka/browser-kit";

const { context, attached } = await openSiteBrowser(chromium, {
  userDataDir: path.join(cacheDir, "playwright-profiles", "splice"), // one profile per site
  attach: process.env.CANDYBAR_CHROME_CDP ?? 9222,                 // a running Chrome first; false never attaches
});
```

- Attached, the context is an `AttachedContext`: `pages()` lists only the tabs it opened (and their pop-ups), `close()` closes those and disconnects, and Chrome keeps running.
- Launched, it's `launchPersistent`: the installed Chrome (`channel: "chrome"`; Playwright's Chrome for Testing is fingerprinted), `--disable-blink-features=AutomationControlled` and no `--enable-automation`, a 1440×900 viewport, and Playwright's bundled Chromium when Chrome isn't installed. `launchBrowser` does the same for `chromium.launch`.
- `new SharedContexts({ idleMs })`: `acquire(key, open)` hands out leases on one window per key for a process that runs for hours; a lease's `close()` closes only the caller's extra tabs. `closeAll()` before handing a profile to another process.

## Serving pages as a DevTools endpoint

```ts
import { startCdp, type CdpPages } from "@btkulka/browser-kit/endpoint";

const server = await startCdp(pages, 9333, onChange, { contextId: "BENHAUS" });
```

The host lists its pages and hands in each page's debugger (Electron's `webContents.debugger`). Scripts see those pages and nothing else; they can use flat sessions, `/json/*`, `Target.*` and cookies. The endpoint listens on 127.0.0.1, answers only a local Host, refuses any WebSocket with an Origin and any request marked as another site's, and opens a page only for a PUT to `/json/new`. A screenshot of a page that paints no frame falls back to `CdpPages.capture`. This subpath needs `ws` (a dependency), so the main entry doesn't load it.

## Tests

`npm test` builds and runs the smoke tests. They need no Chrome: the client talks to the package's own endpoint serving fake pages, and Chrome and Playwright are fakes. `BROWSER_KIT_LIVE=1 npm test` also launches the installed Chrome headless on a throwaway profile (port `BROWSER_KIT_PORT`, default 9399), drives a tab and quits it.
