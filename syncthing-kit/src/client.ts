// Syncthing's REST API (the GUI address, an X-API-Key): status, options, the GUI's login, folders, devices, offers
// waiting for an answer, connections, ignores, a folder's state. Built on @btkulka/http-kit; nothing is retried by
// default (it's on this machine: an answer comes at once or Syncthing isn't running).

import { defaultFetch, retry, send, withQuery, type FetchLike, type FormFields, type SendResult } from "@btkulka/http-kit";
import { HttpError, type HttpErrorInit } from "@btkulka/http-kit";
import type { SyncthingAccess } from "./install.js";

/** Any failed call. `status` is the HTTP status, 0 when Syncthing didn't answer (not running, a timeout). */
export class SyncthingError extends HttpError {
  constructor(message: string, init: HttpErrorInit = {}) {
    super(message, init);
    this.name = "SyncthingError";
  }
}

export interface SyncthingClientOptions extends SyncthingAccess {
  fetch?: FetchLike;
  /** Per attempt. Default 8 000. */
  timeoutMs?: number;
  /** Attempts in all for a 5xx, a timeout or a refused connection. Default 1. */
  attempts?: number;
}

export interface CallOptions {
  signal?: AbortSignal;
}

/** A folder as /rest/config/folders has it (the fields set here; everything else Syncthing keeps is there too). */
export interface SyncthingFolder {
  id: string;
  label?: string;
  path: string;
  type?: "sendreceive" | "sendonly" | "receiveonly" | "receiveencrypted";
  devices: { deviceID: string; introducedBy?: string; encryptionPassword?: string }[];
  fsWatcherEnabled?: boolean;
  fsWatcherDelayS?: number;
  rescanIntervalS?: number;
  paused?: boolean;
  versioning?: { type: string; params?: Record<string, string>; cleanupIntervalS?: number; fsPath?: string; fsType?: string };
  [key: string]: unknown;
}

/** A device as /rest/config/devices has it. */
export interface SyncthingDevice {
  deviceID: string;
  name?: string;
  addresses: string[];
  autoAcceptFolders?: boolean;
  paused?: boolean;
  [key: string]: unknown;
}

export interface SyncthingOptions {
  listenAddresses: string[];
  globalAnnounceEnabled: boolean;
  localAnnounceEnabled: boolean;
  relaysEnabled: boolean;
  natEnabled: boolean;
  urAccepted: number;
  crashReportingEnabled: boolean;
  startBrowser: boolean;
  announceLANAddresses: boolean;
  [key: string]: unknown;
}

export interface SyncthingGui {
  enabled?: boolean;
  address?: string;
  user?: string;
  /** A bcrypt hash once set; Syncthing hashes a plain password PATCHed in. */
  password?: string;
  useTLS?: boolean;
  apiKey?: string;
  [key: string]: unknown;
}

export interface SyncthingStatus {
  myID: string;
  uptime?: number;
  [key: string]: unknown;
}

/** Devices and folders offered to this one and not answered: by device ID (and folder ID). */
export type PendingDevices = Record<string, { name?: string; address?: string; time?: string }>;
export type PendingFolders = Record<string, { offeredBy: Record<string, { label?: string; time?: string }> }>;

export interface SyncthingConnections {
  connections: Record<string, { connected: boolean; address?: string; type?: string; paused?: boolean; [key: string]: unknown }>;
  total?: Record<string, unknown>;
}

export interface SyncthingFolderStatus {
  state: string;
  globalFiles?: number;
  localFiles?: number;
  needFiles?: number;
  needBytes?: number;
  errors?: number;
  pullErrors?: number;
  [key: string]: unknown;
}

export interface SyncthingClient {
  readonly baseUrl: string;
  /** GET /rest/system/ping: true when Syncthing answers with this key. Never throws. */
  ping(options?: CallOptions): Promise<boolean>;
  /** GET /rest/system/status: this device's ID (`myID`) and more. */
  status(options?: CallOptions): Promise<SyncthingStatus>;
  /** GET /rest/system/version. */
  version(options?: CallOptions): Promise<{ version: string; [key: string]: unknown }>;
  options(options?: CallOptions): Promise<SyncthingOptions>;
  patchOptions(patch: Partial<SyncthingOptions>, options?: CallOptions): Promise<void>;
  gui(options?: CallOptions): Promise<SyncthingGui>;
  patchGui(patch: Partial<SyncthingGui>, options?: CallOptions): Promise<void>;
  folders(options?: CallOptions): Promise<SyncthingFolder[]>;
  /** One folder, or undefined when there's none with that ID. */
  folder(id: string, options?: CallOptions): Promise<SyncthingFolder | undefined>;
  /** GET /rest/config/defaults/folder: what a new folder starts from. */
  folderDefaults(options?: CallOptions): Promise<Partial<SyncthingFolder>>;
  /** POST /rest/config/folders (adds, or replaces one with the same ID). */
  addFolder(folder: SyncthingFolder, options?: CallOptions): Promise<void>;
  patchFolder(id: string, patch: Partial<SyncthingFolder>, options?: CallOptions): Promise<void>;
  removeFolder(id: string, options?: CallOptions): Promise<void>;
  devices(options?: CallOptions): Promise<SyncthingDevice[]>;
  /** One device, or undefined when it isn't added. */
  device(id: string, options?: CallOptions): Promise<SyncthingDevice | undefined>;
  /** PUT /rest/config/devices/<id>: adds or replaces it. */
  putDevice(device: SyncthingDevice, options?: CallOptions): Promise<void>;
  patchDevice(id: string, patch: Partial<SyncthingDevice>, options?: CallOptions): Promise<void>;
  removeDevice(id: string, options?: CallOptions): Promise<void>;
  /** Devices that asked to connect and aren't added. Empty when Syncthing won't say. */
  pendingDevices(options?: CallOptions): Promise<PendingDevices>;
  /** Folders offered by added devices and not accepted. */
  pendingFolders(options?: CallOptions): Promise<PendingFolders>;
  connections(options?: CallOptions): Promise<SyncthingConnections>;
  /** POST /rest/db/ignores: a folder's .stignore lines. */
  setIgnores(folder: string, lines: string[], options?: CallOptions): Promise<void>;
  ignores(folder: string, options?: CallOptions): Promise<string[]>;
  folderStatus(folder: string, options?: CallOptions): Promise<SyncthingFolderStatus>;
  /** GET /rest/db/completion: how far a device (or everyone) has a folder (or everything), 0–100. */
  completion(query?: { folder?: string; device?: string }, options?: CallOptions): Promise<{ completion: number; needItems?: number; [key: string]: unknown }>;
  /** POST /rest/db/scan: rescan a folder now (all, without one). */
  scan(folder?: string, options?: CallOptions): Promise<void>;
  /** Whether a config change waits for a restart. */
  restartRequired(options?: CallOptions): Promise<boolean>;
  restart(options?: CallOptions): Promise<void>;
  /** Any other call: `request("GET", "/rest/stats/device")`. */
  request<T = unknown>(method: string, path: string, body?: unknown, options?: CallOptions & { query?: FormFields }): Promise<T>;
}

export function createSyncthingClient(options: SyncthingClientOptions): SyncthingClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const fetchImpl = options.fetch ?? defaultFetch();
  const timeoutMs = options.timeoutMs ?? 8_000;
  const attempts = Math.max(1, Math.floor(options.attempts ?? 1));
  if (!options.apiKey) throw new SyncthingError("No Syncthing API key: read it from its config.xml (readSyncthingAccess).");

  async function call(method: string, path: string, init: CallOptions & { query?: FormFields; body?: unknown; okStatus?: number[] } = {}): Promise<SendResult> {
    const url = withQuery(`${baseUrl}${path}`, init.query);
    const label = `Syncthing ${method} ${path}`;
    const headers: Record<string, string> = { "X-API-Key": options.apiKey };
    let body: string | undefined;
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(init.body);
    }
    try {
      return await retry(
        async () => {
          const r = await send(fetchImpl, url, { method, headers, body }, { timeoutMs, signal: init.signal, label });
          if (r.res.ok || init.okStatus?.includes(r.res.status)) return r;
          const said = r.text.trim().slice(0, 200) || r.res.statusText || "";
          throw new SyncthingError(`${label}: HTTP ${r.res.status}${said ? ` (${said})` : ""}`, { status: r.res.status, body: r.json ?? r.text, url });
        },
        { attempts, baseDelayMs: 300, signal: init.signal },
      );
    } catch (err) {
      if (err instanceof SyncthingError) throw err;
      if (err instanceof HttpError) throw new SyncthingError(err.message, { kind: err.kind, status: err.status, url: err.url, cause: err });
      throw new SyncthingError(String((err as Error)?.message ?? err), { kind: "network", cause: err });
    }
  }

  const get = async <T>(path: string, o: CallOptions & { query?: FormFields } = {}) => (await call("GET", path, o)).json as T;
  const write = async (method: string, path: string, body: unknown, o: CallOptions & { query?: FormFields } = {}) => {
    await call(method, path, { ...o, body });
  };
  /** A GET whose 404 means "there's none". */
  const maybe = async <T>(path: string, o: CallOptions = {}) => {
    const r = await call("GET", path, { ...o, okStatus: [404] });
    return r.res.status === 404 ? undefined : (r.json as T);
  };
  const enc = encodeURIComponent;

  return {
    baseUrl,
    ping: async (o = {}) => {
      try {
        await call("GET", "/rest/system/ping", o);
        return true;
      } catch {
        return false;
      }
    },
    status: (o) => get("/rest/system/status", o),
    version: (o) => get("/rest/system/version", o),
    options: (o) => get("/rest/config/options", o),
    patchOptions: (p, o) => write("PATCH", "/rest/config/options", p, o),
    gui: (o) => get("/rest/config/gui", o),
    patchGui: (p, o) => write("PATCH", "/rest/config/gui", p, o),
    folders: async (o) => (await get<SyncthingFolder[] | null>("/rest/config/folders", o)) ?? [],
    folder: (id, o) => maybe(`/rest/config/folders/${enc(id)}`, o),
    folderDefaults: (o) => get("/rest/config/defaults/folder", o),
    addFolder: (f, o) => write("POST", "/rest/config/folders", f, o),
    patchFolder: (id, p, o) => write("PATCH", `/rest/config/folders/${enc(id)}`, p, o),
    removeFolder: async (id, o = {}) => {
      await call("DELETE", `/rest/config/folders/${enc(id)}`, o);
    },
    devices: async (o) => (await get<SyncthingDevice[] | null>("/rest/config/devices", o)) ?? [],
    device: (id, o) => maybe(`/rest/config/devices/${enc(id)}`, o),
    putDevice: (d, o) => write("PUT", `/rest/config/devices/${enc(d.deviceID)}`, d, o),
    patchDevice: (id, p, o) => write("PATCH", `/rest/config/devices/${enc(id)}`, p, o),
    removeDevice: async (id, o = {}) => {
      await call("DELETE", `/rest/config/devices/${enc(id)}`, o);
    },
    pendingDevices: async (o) => (await get<PendingDevices | null>("/rest/cluster/pending/devices", o)) ?? {},
    pendingFolders: async (o) => (await get<PendingFolders | null>("/rest/cluster/pending/folders", o)) ?? {},
    connections: async (o) => (await get<SyncthingConnections | null>("/rest/system/connections", o)) ?? { connections: {} },
    setIgnores: (folder, lines, o = {}) => write("POST", "/rest/db/ignores", { ignore: lines }, { ...o, query: { folder } }),
    ignores: async (folder, o = {}) => (await get<{ ignore?: string[] | null }>("/rest/db/ignores", { ...o, query: { folder } }))?.ignore ?? [],
    folderStatus: (folder, o = {}) => get("/rest/db/status", { ...o, query: { folder } }),
    completion: (q = {}, o = {}) => get("/rest/db/completion", { ...o, query: { folder: q.folder, device: q.device } }),
    scan: async (folder, o = {}) => {
      await call("POST", "/rest/db/scan", { ...o, query: { folder } });
    },
    restartRequired: async (o) => Boolean((await get<{ requiresRestart?: boolean }>("/rest/config/restart-required", o))?.requiresRestart),
    restart: async (o = {}) => {
      await call("POST", "/rest/system/restart", o);
    },
    request: async <T = unknown>(method: string, path: string, body?: unknown, o: CallOptions & { query?: FormFields } = {}) =>
      (await call(method.toUpperCase(), path.startsWith("/") ? path : `/${path}`, { ...o, body })).json as T,
  };
}
