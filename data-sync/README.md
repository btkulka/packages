# @btkulka/data-sync

An app's SQLite data on every machine of Ben's, without a server. Two parts, used together:

- **Look before serving** (`serveOrAttach`). Before an app starts its server it asks the tailnet whether the same app is already serving on another machine. If it is, this machine's port becomes a pass-through to that one (so the Benhäus tab, the phone and bookmarks keep working, with the other machine's data), and when that machine goes away this one takes over and serves.
- **Snapshots through Syncthing** (`createDataSync`). The machine serving pushes a byte-stable SQL snapshot of its database to the sync folder a few seconds after each change. A machine about to serve pulls the newest snapshot first. The database file itself never travels, so no live SQLite file is ever synced.

Nothing is ever merged. When both machines changed since they last agreed, this machine's copy is backed up, the app keeps serving it, nothing for that app syncs, and Ben is told; he keeps one side (`resolve`).

```ts
import Database from "better-sqlite3";
import { createDataSync, helloRoute, serveOrAttach, servingHello } from "@btkulka/data-sync";

const sync = createDataSync({ app: "habit-tracker", dbPath: DB_PATH, driver: Database, schemaVersion: LATEST, notify: (msg) => benhaus.notify(msg) });
const hello = helloRoute(servingHello("habit-tracker", undefined, () => sync.rows()));

await serveOrAttach({
  app: "habit-tracker",
  port: 42248,
  localRows: () => sync.rows(),     // a machine with data never passes through to an empty or never-synced copy
  serve: () => {
    sync.prepare();                 // pull the other machine's newer data, or hold a conflict
    const db = openDb();            // the app's own open + migrations
    sync.watch(db);                 // push after writes
    http.createServer((req, res) => hello(req, res) || app(req, res)).listen(42248);
  },
});
```

- **Where the pass-through listens.** `host`, one address or a list, should be wherever the app itself listens: an app on `@btkulka/app-server` passes `appHosts()` (127.0.0.1 and the Tailscale address) to both. Left out, it listens on every interface (`0.0.0.0`).
- **The sync folder** is `BENHAUS_SYNC_DIR`, else `~/.benhaus-sync`: one Syncthing folder (`benhaus-data`) shared between Ben's machines over Tailscale only. Each app writes `<app>/snapshot.sql` there: a header line with the manifest (machine, time, rows, schema version, sha), then the SQL. A file whose sha doesn't match its body reads as missing.
- **The verdict** compares each side with what it was when they last agreed (`<dbPath>.sync.json` keeps both shas): only here changed, push; only there changed, pull; both, hold. A machine with no database, or no rows, simply pulls, and never pushes: empty is never data. A snapshot with no rows never replaces rows here; this machine's copy is pushed over it.
- **Newer code wins nothing by accident**: pass `schemaVersion` (the newest `user_version` the app's code knows) and a snapshot from newer code is never pulled; the app here needs updating first.
- **`exclude`** lists tables whose rows stay on each machine (caches, this machine's own settings): never pushed, and kept through a pull.
- **Backups** go to `backups/` beside the database before every pull and when a conflict is held.
- `findRunning` probes `GET /_data-sync/hello` on 127.0.0.1, then every online tailnet machine that runs servers (phones are skipped). Only instances answering `mode: "serving"` count, so two attached machines can't point at each other, and one whose hello says it holds rows is found before an empty one (`servingHello`'s third argument counts them; `sync.rows()` is cheap enough for every hello).
- **Never pass through to the wrong data.** Given `localRows`, a machine holding rows serves its own instead of passing through when the copy serving elsewhere is empty (its hello says `rows: 0`), or when that machine has never synced with this one: neither a history file of its nor a snapshot from it has reached this machine's sync folder. (On 2026-11-10 the Mac, never paired in Syncthing, served an empty copy and the PC passed its port through to it, so Ben's habits looked gone.) A hello from an older build carries no count and is taken at its word if it shares the folder. The peers come from `tailscale status --json` (`TAILSCALE_CLI` overrides the binary; the Mac app's is found on its own). No Tailscale means no peers: the app serves on its own. Each peer carries its Tailscale `userId`, `tags` and `sharee` (in the netmap through a share), and the tailnet this machine's `userId`; `ownPeer(tailnet, peer)` is true only for the same user's untagged, unshared machines, which Benhäus pairs Syncthing with without asking.
- **More than one tailnet.** Different apps can sync on different tailnets (Ben's own and the persona's). Benhäus writes `~/.benhaus/tailnets.json` (`BENHAUS_TAILNETS` overrides): each tailnet's Syncthing folder, and for one Benhäus runs as a userspace tailscaled, its CLI socket and its HTTP proxy, plus which app is on which (`apps`). `tailnetFor(app)` reads it: `createDataSync` and `mirrorFolder` default to that tailnet's folder, and `findRunning`/`serveOrAttach` look for peers with `tailscale --socket` and reach them through the proxy (CONNECT for WebSocket upgrades). No file, or an app it doesn't name, means the system Tailscale and `~/.benhaus-sync`, as before. Making an app reachable from a userspace tailnet (`tailscale serve`) is Benhäus's job, not the app's.
- **Files** (resumes, artwork) aren't in the database: `mirrorFolder({ local, app, name })` keeps a folder the same through `<sync>/<app>/<name>`, copying whatever is missing or newer each way (times kept) and never deleting. Call it before serving and after the app adds a file.
- Virtual tables (FTS) aren't carried yet: `dumpDatabase` refuses them by name.
- Works on a better-sqlite3 `Database` or a node:sqlite `DatabaseSync`; the app hands its driver in, the package imports neither.

## The sync routes and the Benhäus notice

Every synced app serves the same two routes and posts the same notice; they live here.

```ts
import { createBenhausClient } from "@btkulka/benhaus-client";
import { benhausConflictNotice, createDataSync, syncRoutes } from "@btkulka/data-sync";

export const sync = createDataSync({
  app: "habit-tracker", dbPath, driver: DatabaseSync, schemaVersion: MIGRATIONS.length, log: (l) => log.info(l),
  notify: benhausConflictNotice({ benhaus: createBenhausClient({ timeoutMs: 5000 }), name: "Habit Tracker", app: "habit-tracker", warn: log.warn }),
});

syncRoutes(router, { sync, db, enabled: config.sync, offMessage: "Sync is off for this server (HABITS_DB or PORT is overridden)." });
```

- **`syncRoutes(router, options)`** adds `GET /api/sync` (`{ enabled, ...sync.status(db) }`; just `{ enabled: false }` when off) and `POST /api/sync/resolve { keep: "local" | "remote" }` (`{ restart, status }`: "local" pushes this machine's data now, "remote" takes the other machine's at the next start, so the app restarts) to an `@btkulka/app-server` router. Off, a resolve answers 409 with `offMessage`; any other `keep` is a 400. `db` may be a getter; `path` moves them off `/api/sync`. The router is typed structurally (`RouterLike`), so this package imports neither app-server nor anything else.
- **`syncHandler(options)`** is the same as a `(req, res) => Promise<boolean>`, for an app that answers sync before its own API: `const syncApi = syncHandler({ sync, db, enabled })`, then `api: async (req, res) => (await syncApi(req, res)) || api(req, res)`.
- **`benhausConflictNotice({ benhaus, name, app, noun?, vertical?, warn? })`** is `createDataSync`'s `notify`: a Benhäus notice that needs Ben, "<name>: choose whose <noun> to keep" (noun "data" by default, Gourmet Guru's is "kitchen"), the sync's message as its detail, opening `tool:<app>`, in the personal vertical unless told. `benhaus` is the app's benhaus-client (anything with its `notify`); a notice that can't be posted is logged with `warn`, never thrown.
