import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fakeSyncthing } from "./fake-syncthing.test.js";
import { createSyncthingClient, deviceAddresses, ensureFolder, guardGui, isLockedTo, lockToAddress, pairDevice, sharedWith, SyncthingError } from "./index.js";

const root = mkdtempSync(join(tmpdir(), "syncthing-kit-"));
after(() => rmSync(root, { recursive: true, force: true }));

test("deviceAddresses: TCP and QUIC on 22000, IPv6 bracketed", () => {
  assert.deepEqual(deviceAddresses("100.64.0.2"), ["tcp://100.64.0.2:22000", "quic://100.64.0.2:22000"]);
  assert.deepEqual(deviceAddresses("fd7a:115c::1", 22001), ["tcp://[fd7a:115c::1]:22001", "quic://[fd7a:115c::1]:22001"]);
});

test("lockToAddress: listens on the tailnet IP only, nothing found or relayed elsewhere; a second run writes nothing", async () => {
  const s = fakeSyncthing();
  assert.equal(isLockedTo(s.state.options as never, "100.64.0.2"), false);
  assert.equal(await lockToAddress(s.client, "100.64.0.2"), true);
  assert.deepEqual(s.state.options.listenAddresses, ["tcp://100.64.0.2:22000", "quic://100.64.0.2:22000"]);
  assert.equal(s.state.options.relaysEnabled, false);
  assert.equal(s.state.options.globalAnnounceEnabled, false);
  assert.equal(s.state.options.localAnnounceEnabled, false);
  assert.equal(s.state.options.natEnabled, false);
  assert.equal(s.state.options.urAccepted, -1);
  assert.equal(isLockedTo(s.state.options as never, "100.64.0.2"), true);
  const before = s.writes().length;
  assert.equal(await lockToAddress(s.client, "100.64.0.2"), false);
  assert.equal(s.writes().length, before);
  assert.equal(await lockToAddress(s.client, "100.64.0.9"), true, "a new tailnet IP moves it");
});

test("guardGui: a password made once and handed back; one there already is left alone", async () => {
  const s = fakeSyncthing();
  const made = await guardGui(s.client, { user: "ben" });
  assert.equal(made.created, true);
  assert.equal(made.user, "ben");
  assert.ok(made.password && made.password.length >= 20);
  assert.match(String(s.state.gui.password), /^\$2a\$hash/);
  const again = await guardGui(s.client, { user: "other" });
  assert.deepEqual(again, { user: "ben", created: false });
});

test("ensureFolder: made from Syncthing's defaults, versioned, ignores set, path made; an existing one left as it is", async () => {
  const s = fakeSyncthing();
  const path = join(root, "benhaus-sync");
  assert.equal(await ensureFolder(s.client, { id: "benhaus-data", label: "Benhäus data", path }), "created");
  assert.ok(existsSync(path));
  const f = s.state.folders[0]!;
  assert.equal(f.id, "benhaus-data");
  assert.equal(f.label, "Benhäus data");
  assert.equal(f.path, path);
  assert.equal(f.rescanIntervalS, 3600, "defaults kept");
  assert.equal(f.fsWatcherDelayS, 1);
  assert.deepEqual(f.devices, [{ deviceID: "MYID-AAAA" }], "the defaults' devices (this one) kept");
  assert.deepEqual(f.versioning, { type: "simple", params: { keep: "10" }, cleanupIntervalS: 3600, fsPath: "", fsType: "basic" });
  assert.deepEqual(s.state.ignores["benhaus-data"], ["(?d).DS_Store", "(?d)Thumbs.db", "(?d)desktop.ini", "*.tmp", "*.incoming"]);
  const before = s.writes().length;
  assert.equal(await ensureFolder(s.client, { id: "benhaus-data", path: join(root, "elsewhere") }), "exists");
  assert.equal(s.writes().length, before);
  await ensureFolder(s.client, { id: "plain", path: join(root, "plain"), versioning: null, ignores: [], mkdir: false });
  assert.equal(s.state.folders[1]!.versioning, undefined);
  assert.equal(s.state.ignores.plain, undefined);
});

test("pairDevice: added at its tailnet address, folders shared, moved when its IP changes, nothing written when nothing differs", async () => {
  const s = fakeSyncthing();
  await ensureFolder(s.client, { id: "benhaus-data", path: join(root, "p1") });
  const first = await pairDevice(s.client, { deviceId: "PEER-BBBB", name: "macbook", ip: "100.64.0.3", folders: ["benhaus-data", "missing"] });
  assert.deepEqual(first, { device: "added", shared: ["benhaus-data"] });
  const d = s.state.devices.find((x) => x.deviceID === "PEER-BBBB")!;
  assert.deepEqual(d.addresses, ["tcp://100.64.0.3:22000", "quic://100.64.0.3:22000"]);
  assert.equal(d.autoAcceptFolders, false);
  assert.deepEqual(await sharedWith(s.client, "PEER-BBBB"), ["benhaus-data"]);

  const before = s.writes().length;
  assert.deepEqual(await pairDevice(s.client, { deviceId: "PEER-BBBB", ip: "100.64.0.3", folders: ["benhaus-data"] }), { device: "unchanged", shared: [] });
  assert.equal(s.writes().length, before);

  assert.equal((await pairDevice(s.client, { deviceId: "PEER-BBBB", ip: "100.64.0.4" })).device, "updated");
  assert.deepEqual(s.state.devices.find((x) => x.deviceID === "PEER-BBBB")!.addresses, ["tcp://100.64.0.4:22000", "quic://100.64.0.4:22000"]);
});

test("the client: a 404 folder or device is undefined, other failures are SyncthingError, a refused connection is status 0", async () => {
  const s = fakeSyncthing({ pending: { "PEER-CCCC": { name: "guest" } }, connected: ["PEER-BBBB"] });
  assert.equal(await s.client.folder("nope"), undefined);
  assert.equal(await s.client.device("nope"), undefined);
  assert.equal((await s.client.status()).myID, "MYID-AAAA");
  assert.deepEqual(Object.keys(await s.client.pendingDevices()), ["PEER-CCCC"]);
  assert.equal((await s.client.connections()).connections["PEER-BBBB"]?.connected, true);
  assert.equal((await s.client.folderStatus("x")).state, "idle");
  assert.deepEqual(await s.client.ignores("none"), []);
  const err = await s.client.request("GET", "/rest/unknown").catch((e: unknown) => e);
  assert.ok(err instanceof SyncthingError);
  assert.equal(err.status, 404);
  assert.match(err.message, /Syncthing GET \/rest\/unknown: HTTP 404/);
  s.state.down = true;
  assert.equal(await s.client.ping(), false);
  const down = await s.client.status().catch((e: unknown) => e);
  assert.ok(down instanceof SyncthingError);
  assert.equal(down.status, 0);
  assert.equal(down.kind, "network");
  assert.throws(() => createSyncthingClient({ baseUrl: "http://x", apiKey: "" }), /No Syncthing API key/);
});
