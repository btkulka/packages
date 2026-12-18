# @btkulka/syncthing-kit

Syncthing on Ben's machines, set up the way `@btkulka/data-sync` expects to find it. It has three parts:

- **Syncthing itself:** find it, install it (winget on Windows, Homebrew on a Mac), make its config, and start it detached.
- **A REST client** for its config.
- **Setup steps** that read first and write only what differs, so they can run every few minutes:
  - lock it to one address;
  - make a GUI password once;
  - make a versioned folder;
  - add a peer at its tailnet address, with folders shared.

Node only. Processes go through `@btkulka/proc-kit` and requests through `@btkulka/http-kit`. It was lifted from the generic half of Benhäus's `src/main/machineSync.ts`.

```json
"dependencies": { "@btkulka/syncthing-kit": "file:../packages/syncthing-kit" }
```

```ts
import { tailnet, defaultSyncDir } from "@btkulka/data-sync";
import { ensureSyncthing, guardGui, ensureFolder, lockToAddress, pairDevice } from "@btkulka/syncthing-kit";

const t = await tailnet({ timeoutMs: 6000 });
const st = await ensureSyncthing({ install: true, start: true, guiUser: "ben" });   // never throws: st.error
if (st.client) {
  const login = await guardGui(st.client, { user: "ben" });          // login.password only when made now: keep it
  await ensureFolder(st.client, { id: "benhaus-data", label: "Benhäus data", path: defaultSyncDir() });
  if (t.self?.ip) await lockToAddress(st.client, t.self.ip);         // tailnet only
  await pairDevice(st.client, { deviceId, name, ip: peer.ip, folders: ["benhaus-data"] });   // a peer you trust
}
```

## API

```ts
// Syncthing on this machine
findSyncthing(o?): string | undefined               // SYNCTHING_BIN, winget's Links / Homebrew, then PATH
installSyncthing(o?): Promise<void>                 // winget (already installed is fine) or brew; throws with the installer's last line
syncthingConfigPath(bin): Promise<string | undefined>                    // from `syncthing paths`
generateSyncthingConfig(bin, { guiUser? }): Promise<void>               // `syncthing generate --no-port-probing`
parseSyncthingConfig(xml) / readSyncthingAccess(file): { baseUrl, apiKey } | undefined
startSyncthing(bin, { windowsTask?: "Syncthing" | null; log? }): Promise<"task" | "spawned">
ensureSyncthing({ install?, start?, guiUser?, waitMs?: 20000 }): Promise<{ installed, running, bin?, configFile?, access?, client?, deviceId?, error? }>
// each takes { platform?, env?, run?, exists?, which? } for tests

// REST
createSyncthingClient({ baseUrl, apiKey, fetch?, timeoutMs?: 8000, attempts?: 1 }): SyncthingClient
  ping() status() version() options() patchOptions() gui() patchGui()
  folders() folder(id) folderDefaults() addFolder(f) patchFolder(id, p) removeFolder(id)
  devices() device(id) putDevice(d) patchDevice(id, p) removeDevice(id)
  pendingDevices() pendingFolders() connections() setIgnores(folder, lines) ignores(folder)
  folderStatus(folder) completion({ folder?, device? }) scan(folder?) restartRequired() restart()
  request(method, path, body?, { query? })
SyncthingError (an HttpError: status 0 when Syncthing didn't answer)

// setup
lockToAddress(client, ip, port?: 22000): Promise<boolean>        // wrote anything?
lockedOptions(ip, port?); isLockedTo(options, ip); deviceAddresses(ip, port?)
guardGui(client, { user?, password? }): Promise<{ user, password?, created }>
ensureFolder(client, { id, path, label?, versioning?, ignores?: DEFAULT_IGNORES, fsWatcherDelayS?: 1, devices?, mkdir?: true }): Promise<"created" | "exists">
pairDevice(client, { deviceId, ip, name?, port?, folders?, autoAcceptFolders?: false }): Promise<{ device: "added" | "updated" | "unchanged", shared }>
sharedWith(client, deviceId): Promise<string[]>
```

- **Locked to an address.** Syncthing listens only on `tcp://<ip>:22000` and `quic://<ip>:22000`. Global and local discovery, relays, NAT punching, usage reports, crash reports and the browser at start are all off. Peers are added at their own tailnet address, so nothing is found or relayed through anyone else's servers. `isLockedTo` reads it back without writing.
- **The GUI password comes back once.** Syncthing keeps only a bcrypt hash, so the app stores the password it is handed (Benhäus keeps it as its `syncthing` credential). There's no credential adapter here: nobody types this one in.
- **Folders.** `ensureFolder` starts from Syncthing's own defaults, with simple versioning keeping 10 copies and the usual ignores (`.DS_Store`, `Thumbs.db`, `desktop.ini`, `*.tmp`, `*.incoming`). `*.tmp` also covers fs-kit's and data-sync's temp files. An existing folder is never changed.
- **Trust is the app's call.** `pairDevice` pairs whoever it's given. Benhäus still decides who that is: the hello on port 4792, `ownPeer`, Ben's Pair and Ignore answers in `sync-pairing.json`, and which pending offers to take.
- **TLS.** A GUI with `tls="true"` reads as `https://`, but Node's fetch rejects Syncthing's self-signed certificate. Pass a `fetch` that trusts it, or keep the GUI on plain HTTP bound to 127.0.0.1 (Syncthing's default, and Benhäus's).

## Next to data-sync

data-sync assumes all of this is already done. It writes `<app>/snapshot.sql` and its history into the sync folder and reads the tailnet. Neither package imports the other. An app (Benhäus) uses both:

- data-sync's `tailnet()` gives `self.ip` for `lockToAddress` and the peers for pairing.
- `defaultSyncDir()` or `tailnetFor(app).syncDir` gives the folder's `path`. Benhäus's folder ID `benhaus-data` stays Benhäus's constant.

## Moving Benhäus onto it (`src/main/machineSync.ts`)

| Was | Now | Differences |
|---|---|---|
| `run` (execFile) | `defaultRunner` | Gives `stdout`/`stderr`/`code`. Benhäus's `out`/`err` were the same thing. |
| `syncthingBin` | `findSyncthing()` | Also reads `SYNCTHING_BIN`. The PATH lookup is proc-kit's `findExecutable` instead of spawning `where`/`which`. |
| `configFile` | `syncthingConfigPath(bin)` | none |
| `apiOf` | `readSyncthingAccess(file)` → `createSyncthingClient(access)` | The API key is read inside `<gui>` first. `[::]` is read as `[::1]`. |
| `rest`, `alive` | `client.*`, `client.ping()` | Errors are `SyncthingError` (`status`, `kind`). A 404 from `folder()` or `device()` is `undefined`, not a throw. |
| `installSyncthing` | `installSyncthing()` | The `installing` flag in the state stays in Benhäus, set around the call. |
| `startSyncthing`, `waitAlive` | `startSyncthing(bin)`; `ensureSyncthing({ start: true })` waits | The spawn is proc-kit's `spawnDetached`. |
| the `generate` step in `checkMachineSync` | `generateSyncthingConfig(bin, { guiUser: "ben" })` or `ensureSyncthing` | `ensureSyncthing` also generates when the file exists but has no key. |
| `lockToTailnet` | `lockToAddress(client, ip)` | Returns whether it wrote. Benhäus used the result as `tailnetOnly`, so use `true`, or `isLockedTo(await client.options(), ip)`. |
| the look-only `tailnetOnly` check | `isLockedTo(options, ip)` | It also needs at least one listen address. |
| `guardGui` | `guardGui(client, { user: "ben" })`, then `setCredential(...)` with `password` when `created` | none |
| `ensureFolder` | `ensureFolder(client, { id: SYNC_FOLDER_ID, label: "Benhäus data", path: SYNC_DIR() })` | none |
| `pair`'s inner `add` | `pairDevice(client, { deviceId, name, ip, folders: [SYNC_FOLDER_ID] })` | Reads the device and folder itself instead of from lists fetched up front: a few more GETs per peer. |
| `/rest/cluster/pending/devices`, `/rest/system/connections` | `client.pendingDevices()`, `client.connections()` | Benhäus's `.catch` fallbacks become `.catch(() => ({}))` as before. |

These stay in Benhäus: the state and its listeners, Tailscale states and notices, the hello server and `askPeer`, `trustOf`, the pairing file and `recordPairing`/`answerPairing`, app sync states and conflicts, the timer, and the credential.

## Tests

`npm test`: 15 tests on `node:test`, against a pretend Syncthing behind a fake fetch (config in memory) and a fake command runner. Nothing installs or starts anything.
