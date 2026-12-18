// Setting Syncthing up the way Ben's machines use it: reachable only at one address (the tailnet IP), nothing found
// or relayed through anyone else's servers, a GUI password, a folder with simple versioning and the usual ignores,
// and a peer added at its own address with folders shared. Each step reads first and writes only what differs, so
// it can run every few minutes. Which peers to trust, and where the password is kept, is the app's business.

import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { waitFor } from "@btkulka/proc-kit";
import { createSyncthingClient, type SyncthingClient, type SyncthingFolder, type SyncthingOptions } from "./client.js";
import { findSyncthing, generateSyncthingConfig, installSyncthing, readSyncthingAccess, startSyncthing, syncthingConfigPath, type PlatformOptions, type SyncthingAccess } from "./install.js";

/** Syncthing's sync protocol port. */
export const SYNC_PORT = 22000;

/** A device's TCP and QUIC addresses at one IP: `tcp://<ip>:22000`, `quic://<ip>:22000`. IPv6 is bracketed. */
export function deviceAddresses(ip: string, port = SYNC_PORT): string[] {
  const host = ip.includes(":") && !ip.startsWith("[") ? `[${ip}]` : ip;
  return [`tcp://${host}:${port}`, `quic://${host}:${port}`];
}

/** The options that keep Syncthing to one address: listening there only, no discovery, relays, NAT punching, usage or crash reports, no browser. */
export function lockedOptions(ip: string, port = SYNC_PORT): Partial<SyncthingOptions> {
  return {
    listenAddresses: deviceAddresses(ip, port),
    globalAnnounceEnabled: false,
    localAnnounceEnabled: false,
    relaysEnabled: false,
    natEnabled: false,
    urAccepted: -1,
    crashReportingEnabled: false,
    startBrowser: false,
    announceLANAddresses: false,
  };
}

/** Whether options already keep Syncthing to `ip`: every listen address on it, relays and global discovery off. */
export function isLockedTo(options: Pick<SyncthingOptions, "listenAddresses" | "relaysEnabled" | "globalAnnounceEnabled">, ip: string): boolean {
  const addrs = options.listenAddresses ?? [];
  return addrs.length > 0 && !options.relaysEnabled && !options.globalAnnounceEnabled && addrs.every((a) => a.includes(ip));
}

/** Locks Syncthing to `ip` (lockedOptions), writing only when something differs. Returns whether it wrote. */
export async function lockToAddress(client: SyncthingClient, ip: string, port = SYNC_PORT): Promise<boolean> {
  const want = lockedOptions(ip, port);
  const now = await client.options();
  const differs = Object.entries(want).some(([k, v]) => JSON.stringify(now[k]) !== JSON.stringify(v));
  if (differs) await client.patchOptions(want);
  return differs;
}

export interface GuardGuiResult {
  user: string;
  /** The password made now; undefined when the GUI had one already (Syncthing keeps only its hash). */
  password?: string;
  created: boolean;
}

/**
 * A GUI login when there's none: `user` (default the one there, else "admin") and a random password (or yours),
 * which comes back once for the app to keep (a Benhäus credential, say). Syncthing stores only the hash.
 */
export async function guardGui(client: SyncthingClient, options: { user?: string; password?: string } = {}): Promise<GuardGuiResult> {
  const gui = await client.gui();
  const user = gui.user || options.user || "admin";
  if (gui.password) return { user, created: false };
  const password = options.password ?? randomBytes(18).toString("base64url");
  await client.patchGui({ user, password });
  return { user, password, created: true };
}

/** Ignore patterns for a folder of app data: OS litter and half-written files. */
export const DEFAULT_IGNORES = ["(?d).DS_Store", "(?d)Thumbs.db", "(?d)desktop.ini", "*.tmp", "*.incoming"];

export interface EnsureFolderOptions {
  id: string;
  path: string;
  label?: string;
  /** Default: simple versioning keeping 10 old copies, cleaned hourly. null for none. */
  versioning?: SyncthingFolder["versioning"] | null;
  /** Default DEFAULT_IGNORES; [] for none. Written only when the folder is made. */
  ignores?: string[];
  /** Seconds the watcher waits before syncing a change. Default 1. */
  fsWatcherDelayS?: number;
  /** Devices to share it with from the start (besides those Syncthing's defaults name, this one). */
  devices?: string[];
  /** Make the path on disk first. Default true. */
  mkdir?: boolean;
}

/** A folder from Syncthing's defaults when there's none with that ID. Returns whether it made one; an existing folder is left as it is. */
export async function ensureFolder(client: SyncthingClient, o: EnsureFolderOptions): Promise<"created" | "exists"> {
  if (await client.folder(o.id)) return "exists";
  if (o.mkdir !== false) mkdirSync(o.path, { recursive: true });
  const defaults = await client.folderDefaults();
  const versioning = o.versioning === undefined ? { type: "simple", params: { keep: "10" }, cleanupIntervalS: 3600, fsPath: "", fsType: "basic" } : o.versioning;
  await client.addFolder({
    ...defaults,
    id: o.id,
    label: o.label ?? o.id,
    path: o.path,
    fsWatcherDelayS: o.fsWatcherDelayS ?? 1,
    devices: [...(defaults.devices ?? []), ...(o.devices ?? []).filter((id) => !defaults.devices?.some((d) => d.deviceID === id)).map((deviceID) => ({ deviceID }))],
    ...(versioning ? { versioning } : {}),
  });
  const ignores = o.ignores ?? DEFAULT_IGNORES;
  if (ignores.length) await client.setIgnores(o.id, ignores);
  return "created";
}

export interface PairDeviceOptions {
  deviceId: string;
  name?: string;
  /** Reach it only here (its tailnet IP). */
  ip: string;
  port?: number;
  /** Folders to share with it. */
  folders?: string[];
  /** Let it add folders here on its own. Default false. */
  autoAcceptFolders?: boolean;
}

export interface PairDeviceResult {
  /** added: new here; updated: its addresses changed; unchanged. */
  device: "added" | "updated" | "unchanged";
  /** The folders newly shared with it. */
  shared: string[];
}

/**
 * Adds a peer at its own address (or moves it there) and shares folders with it, writing only what differs. A
 * folder that isn't there is skipped. Whether the peer may have the data is the caller's call.
 */
export async function pairDevice(client: SyncthingClient, o: PairDeviceOptions): Promise<PairDeviceResult> {
  const addresses = deviceAddresses(o.ip, o.port);
  const had = await client.device(o.deviceId);
  let device: PairDeviceResult["device"] = "unchanged";
  if (!had) {
    await client.putDevice({ deviceID: o.deviceId, name: o.name ?? o.deviceId.slice(0, 7), addresses, autoAcceptFolders: o.autoAcceptFolders ?? false });
    device = "added";
  } else if (JSON.stringify(had.addresses) !== JSON.stringify(addresses)) {
    await client.patchDevice(o.deviceId, { addresses });
    device = "updated";
  }
  const shared: string[] = [];
  for (const id of o.folders ?? []) {
    const f = await client.folder(id);
    if (!f || f.devices.some((d) => d.deviceID === o.deviceId)) continue;
    await client.patchFolder(id, { devices: [...f.devices.map(({ deviceID }) => ({ deviceID })), { deviceID: o.deviceId }] });
    shared.push(id);
  }
  return { device, shared };
}

/** Folders shared with a device, by ID. */
export async function sharedWith(client: SyncthingClient, deviceId: string): Promise<string[]> {
  return (await client.folders()).filter((f) => f.devices.some((d) => d.deviceID === deviceId)).map((f) => f.id);
}

export interface EnsureSyncthingOptions extends PlatformOptions {
  /** Install it when it isn't (winget, Homebrew). Default false: only look. */
  install?: boolean;
  /** Make a config when there's none, and start it when it isn't running. Default false: only look. */
  start?: boolean;
  /** The GUI user a new config gets. */
  guiUser?: string;
  /** How long to wait for it to answer after starting it. Default 20 000. */
  waitMs?: number;
  /** Passed to the REST client (tests). */
  fetch?: SyncthingClientFetch;
  /** Stands in for the start (tests). */
  startWith?: (bin: string) => Promise<unknown>;
}

type SyncthingClientFetch = Parameters<typeof createSyncthingClient>[0]["fetch"];

export interface SyncthingSetup {
  installed: boolean;
  running: boolean;
  bin?: string;
  configFile?: string;
  access?: SyncthingAccess;
  /** Set when it's running. */
  client?: SyncthingClient;
  deviceId?: string;
  /** What stopped a step (an install that failed, a start that timed out). */
  error?: string;
}

/**
 * Finds Syncthing and its config and asks whether it's running; with `install` and `start`, installs it, makes a
 * config and starts it first. Never throws: what went wrong is in `error`. The folders, the lock to an address and
 * pairing are the next steps (ensureFolder, lockToAddress, pairDevice).
 */
export async function ensureSyncthing(o: EnsureSyncthingOptions = {}): Promise<SyncthingSetup> {
  const out: SyncthingSetup = { installed: false, running: false };
  try {
    let bin = findSyncthing(o);
    if (!bin && o.install) {
      await installSyncthing(o);
      bin = findSyncthing(o);
    }
    if (!bin) return out;
    out.installed = true;
    out.bin = bin;
    let file = await syncthingConfigPath(bin, o);
    if (file && !readSyncthingAccess(file) && o.start) {
      await generateSyncthingConfig(bin, { run: o.run, guiUser: o.guiUser });
      file = await syncthingConfigPath(bin, o);
    }
    out.configFile = file;
    const connect = () => {
      const access = file ? readSyncthingAccess(file) : undefined;
      return access ? { access, client: createSyncthingClient({ ...access, fetch: o.fetch }) } : undefined;
    };
    let c = connect();
    if (!(c && (await c.client.ping())) && o.start) {
      await (o.startWith ? o.startWith(bin) : startSyncthing(bin, o));
      const up = await waitFor(async () => Boolean((c = connect()) && (await c.client.ping())), { timeoutMs: o.waitMs ?? 20_000, intervalMs: 500 });
      if (!up) out.error = "Syncthing was started but didn't answer in time.";
    }
    if (c) out.access = c.access;
    if (c && (await c.client.ping())) {
      out.running = true;
      out.client = c.client;
      out.deviceId = (await c.client.status()).myID;
    }
  } catch (e) {
    out.error = (e as Error).message;
  }
  return out;
}
