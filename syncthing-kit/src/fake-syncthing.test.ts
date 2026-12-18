// A pretend Syncthing behind a fake fetch: its config in memory, answering the REST calls the kit makes, every
// request recorded. Nothing talks to a real Syncthing. It's a .test file so neither build ships it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FetchLike } from "@btkulka/http-kit";
import { createSyncthingClient, type SyncthingDevice, type SyncthingFolder, type SyncthingGui, type SyncthingOptions } from "./index.js";

export interface FakeState {
  apiKey: string;
  myID: string;
  options: Partial<SyncthingOptions>;
  gui: SyncthingGui;
  folders: SyncthingFolder[];
  devices: SyncthingDevice[];
  ignores: Record<string, string[]>;
  pending: Record<string, { name?: string }>;
  connected: string[];
  /** Answer nothing (Syncthing not running). */
  down: boolean;
}

export interface FakeRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}

export function fakeSyncthing(over: Partial<FakeState> = {}) {
  const state: FakeState = {
    apiKey: "key",
    myID: "MYID-AAAA",
    options: { listenAddresses: ["default"], globalAnnounceEnabled: true, localAnnounceEnabled: true, relaysEnabled: true, natEnabled: true, urAccepted: 0, crashReportingEnabled: true, startBrowser: true, announceLANAddresses: true },
    gui: { user: "", password: "" },
    folders: [],
    devices: [{ deviceID: "MYID-AAAA", name: "me", addresses: ["dynamic"] }],
    ignores: {},
    pending: {},
    connected: [],
    down: false,
    ...over,
  };
  const requests: FakeRequest[] = [];
  const writes = () => requests.filter((r) => r.method !== "GET");
  const json = (status: number, body?: unknown) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? "" : JSON.stringify(body)) });

  const fetch: FetchLike = async (url, init = {}) => {
    if (state.down) throw new Error("connect ECONNREFUSED 127.0.0.1:8384");
    const u = new URL(url);
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), body });
    if (init.headers?.["X-API-Key"] !== state.apiKey) return json(403, "CSRF Error");
    const p = u.pathname;
    const folderId = /^\/rest\/config\/folders\/(.+)$/.exec(p)?.[1];
    const deviceId = /^\/rest\/config\/devices\/(.+)$/.exec(p)?.[1];
    if (p === "/rest/system/ping") return json(200, { ping: "pong" });
    if (p === "/rest/system/status") return json(200, { myID: state.myID });
    if (p === "/rest/config/options") {
      if (method === "PATCH") Object.assign(state.options, body);
      return json(200, method === "GET" ? state.options : undefined);
    }
    if (p === "/rest/config/gui") {
      if (method === "PATCH") Object.assign(state.gui, body, body.password ? { password: `$2a$hash(${body.password})` } : {});
      return json(200, method === "GET" ? state.gui : undefined);
    }
    if (p === "/rest/config/folders") {
      if (method === "POST") state.folders = [...state.folders.filter((f) => f.id !== body.id), body];
      return json(200, method === "GET" ? state.folders : undefined);
    }
    if (p === "/rest/config/defaults/folder") return json(200, { rescanIntervalS: 3600, fsWatcherEnabled: true, type: "sendreceive", devices: [{ deviceID: state.myID }] });
    if (folderId) {
      const f = state.folders.find((x) => x.id === decodeURIComponent(folderId));
      if (!f) return json(404, "No folder with given ID");
      if (method === "PATCH") Object.assign(f, body);
      if (method === "DELETE") state.folders = state.folders.filter((x) => x !== f);
      return json(200, method === "GET" ? f : undefined);
    }
    if (p === "/rest/config/devices") return json(200, state.devices);
    if (deviceId) {
      const id = decodeURIComponent(deviceId);
      const d = state.devices.find((x) => x.deviceID === id);
      if (method === "PUT") {
        state.devices = [...state.devices.filter((x) => x.deviceID !== id), body];
        return json(200);
      }
      if (!d) return json(404, "No device with given ID");
      if (method === "PATCH") Object.assign(d, body);
      return json(200, method === "GET" ? d : undefined);
    }
    if (p === "/rest/db/ignores") {
      const folder = u.searchParams.get("folder")!;
      if (method === "POST") state.ignores[folder] = body.ignore;
      return json(200, { ignore: state.ignores[folder] ?? null });
    }
    if (p === "/rest/cluster/pending/devices") return json(200, state.pending);
    if (p === "/rest/system/connections") return json(200, { connections: Object.fromEntries(state.connected.map((id) => [id, { connected: true }])) });
    if (p === "/rest/db/status") return json(200, { state: "idle", needFiles: 0 });
    return json(404, "Not found");
  };
  const client = createSyncthingClient({ baseUrl: "http://127.0.0.1:8384", apiKey: state.apiKey, fetch });
  return { state, requests, writes, fetch, client };
}

test("the fake answers with the key, refuses without it, and records requests", async () => {
  const { client, fetch, requests } = fakeSyncthing();
  assert.equal(await client.ping(), true);
  assert.equal(await createSyncthingClient({ baseUrl: "http://127.0.0.1:8384", apiKey: "wrong", fetch }).ping(), false);
  assert.equal(requests.length, 2);
});
