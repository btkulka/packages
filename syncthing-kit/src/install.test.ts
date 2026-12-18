import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fakeSyncthing } from "./fake-syncthing.test.js";
import {
  ensureSyncthing,
  findSyncthing,
  generateSyncthingConfig,
  installSyncthing,
  knownSyncthingPaths,
  parseSyncthingConfig,
  readSyncthingAccess,
  startSyncthing,
  syncthingConfigPath,
  type Runner,
  type RunResult,
} from "./index.js";

const root = mkdtempSync(join(tmpdir(), "syncthing-kit-install-"));
after(() => rmSync(root, { recursive: true, force: true }));

const res = (ok: boolean, stdout = "", stderr = ""): RunResult => ({ ok, code: ok ? 0 : 1, stdout, stderr });

/** A runner that answers by the command line, and records each one. */
function fakeRunner(answers: Record<string, RunResult | ((args: string[]) => RunResult)>) {
  const ran: string[] = [];
  const run: Runner = async (file, args) => {
    const line = [file, ...args].join(" ");
    ran.push(line);
    const key = Object.keys(answers).find((k) => line.startsWith(k));
    const a = key ? answers[key]! : res(false, "", `${file}: not found`);
    return typeof a === "function" ? a(args) : a;
  };
  return { run, ran };
}

const CONFIG = (addr: string, tls = false) => `<configuration version="37">
  <folder id="default" path="~/Sync"></folder>
  <gui enabled="true" tls="${tls}" debugging="false">
    <address>${addr}</address>
    <apikey>KEY123</apikey>
    <theme>default</theme>
  </gui>
</configuration>`;

test("parseSyncthingConfig: the GUI address and API key; 0.0.0.0 read as this machine; TLS as https", () => {
  assert.deepEqual(parseSyncthingConfig(CONFIG("127.0.0.1:8384")), { baseUrl: "http://127.0.0.1:8384", apiKey: "KEY123" });
  assert.deepEqual(parseSyncthingConfig(CONFIG("0.0.0.0:8384", true)), { baseUrl: "https://127.0.0.1:8384", apiKey: "KEY123" });
  assert.equal(parseSyncthingConfig("<configuration><gui><address>x</address></gui></configuration>"), undefined);
  assert.equal(parseSyncthingConfig("not xml"), undefined);
  const file = join(root, "config.xml");
  writeFileSync(file, CONFIG("127.0.0.1:8385"));
  assert.equal(readSyncthingAccess(file)?.baseUrl, "http://127.0.0.1:8385");
  assert.equal(readSyncthingAccess(join(root, "none.xml")), undefined);
});

test("findSyncthing: SYNCTHING_BIN, then where installers put it, then PATH", () => {
  const winget = join("C:\\Users\\ben\\AppData\\Local", "Microsoft", "WinGet", "Links", "syncthing.exe");
  assert.deepEqual(knownSyncthingPaths("win32", { LOCALAPPDATA: "C:\\Users\\ben\\AppData\\Local" }), [winget]);
  assert.deepEqual(knownSyncthingPaths("darwin", {}), ["/opt/homebrew/bin/syncthing", "/usr/local/bin/syncthing"]);
  const none = () => null;
  assert.equal(findSyncthing({ platform: "darwin", env: { SYNCTHING_BIN: "/x/st" }, exists: (p) => p === "/x/st", which: none }), "/x/st");
  assert.equal(findSyncthing({ platform: "darwin", env: {}, exists: (p) => p === "/usr/local/bin/syncthing", which: none }), "/usr/local/bin/syncthing");
  assert.equal(findSyncthing({ platform: "darwin", env: {}, exists: () => false, which: () => "/path/syncthing" }), "/path/syncthing");
  assert.equal(findSyncthing({ platform: "darwin", env: {}, exists: () => false, which: none }), undefined);
});

test("installSyncthing: winget on Windows (already installed counts), Homebrew on a Mac, an error with the installer's last line", async () => {
  const w = fakeRunner({ winget: res(true) });
  await installSyncthing({ platform: "win32", run: w.run });
  assert.match(w.ran[0]!, /^winget install --id Syncthing\.Syncthing -e --silent/);
  await installSyncthing({ platform: "win32", run: fakeRunner({ winget: res(false, "Found an existing package already installed.") }).run });
  await assert.rejects(installSyncthing({ platform: "win32", run: fakeRunner({ winget: res(false, "", "line one\nNo package found\n") }).run }), /winget couldn't install Syncthing: No package found/);
  const b = fakeRunner({ "/opt/homebrew/bin/brew": res(true) });
  await installSyncthing({ platform: "darwin", run: b.run, exists: (p) => p === "/opt/homebrew/bin/brew" });
  assert.deepEqual(b.ran, ["/opt/homebrew/bin/brew install syncthing"]);
  await assert.rejects(installSyncthing({ platform: "darwin", run: b.run, exists: () => false }), /needs Homebrew/);
  await assert.rejects(installSyncthing({ platform: "linux" }), /package manager/);
});

test("syncthingConfigPath reads `syncthing paths`; generateSyncthingConfig passes the GUI user", async () => {
  const out = "Configuration file:\n\tC:\\Users\\ben\\AppData\\Local\\Syncthing\\config.xml\n\nDatabase location:\n\tC:\\db\n";
  const r = fakeRunner({ "st paths": res(true, out), "st generate": res(true) });
  assert.equal(await syncthingConfigPath("st", { run: r.run }), "C:\\Users\\ben\\AppData\\Local\\Syncthing\\config.xml");
  assert.equal(await syncthingConfigPath("st", { run: fakeRunner({}).run }), undefined);
  await generateSyncthingConfig("st", { run: r.run, guiUser: "ben" });
  assert.equal(r.ran.at(-1), "st generate --no-port-probing --gui-user=ben");
  await assert.rejects(generateSyncthingConfig("st", { run: fakeRunner({}).run }), /syncthing generate failed/);
});

test("startSyncthing: the Windows logon task when there is one, else a detached `serve --no-browser`", async () => {
  const spawned: string[] = [];
  const spawn = (cmd: string, args: string[]) => spawned.push([cmd, ...args].join(" "));
  const task = fakeRunner({ "schtasks /Query": res(true), "schtasks /Run": res(true) });
  assert.equal(await startSyncthing("st.exe", { platform: "win32", run: task.run, spawn }), "task");
  assert.deepEqual(task.ran, ["schtasks /Query /TN Syncthing", "schtasks /Run /TN Syncthing"]);
  assert.equal(await startSyncthing("st.exe", { platform: "win32", run: fakeRunner({}).run, spawn }), "spawned");
  assert.equal(await startSyncthing("st", { platform: "darwin", spawn }), "spawned");
  assert.deepEqual(spawned, ["st.exe serve --no-browser --no-console", "st serve --no-browser"]);
});

test("ensureSyncthing: only looks unless told; installs, makes a config, starts it and waits for it", async () => {
  const file = join(root, "ensure", "config.xml");
  const paths = res(true, `Configuration file:\n\t${file}\n`);
  const s = fakeSyncthing({ apiKey: "KEY123" });
  s.state.down = true;
  let installed = false;
  const base = {
    platform: "darwin" as const,
    env: {},
    which: () => (installed ? "/usr/local/bin/syncthing" : null),
    exists: (p: string) => p === "/opt/homebrew/bin/brew",
    fetch: s.fetch,
    waitMs: 2000,
  };
  const looked = await ensureSyncthing({ ...base, run: fakeRunner({}).run });
  assert.deepEqual(looked, { installed: false, running: false });

  const r = fakeRunner({
    "/opt/homebrew/bin/brew install": () => ((installed = true), res(true)),
    "/usr/local/bin/syncthing paths": paths,
    "/usr/local/bin/syncthing generate": () => {
      rmSync(join(root, "ensure"), { recursive: true, force: true });
      mkdirSync(join(root, "ensure"), { recursive: true });
      writeFileSync(file, CONFIG("127.0.0.1:8384"));
      return res(true);
    },
  });
  const set = await ensureSyncthing({
    ...base,
    run: r.run,
    install: true,
    start: true,
    guiUser: "ben",
    startWith: async () => {
      setTimeout(() => (s.state.down = false), 50);
    },
  });
  assert.equal(set.error, undefined);
  assert.equal(set.installed, true);
  assert.equal(set.running, true);
  assert.equal(set.bin, "/usr/local/bin/syncthing");
  assert.equal(set.configFile, file);
  assert.equal(set.deviceId, "MYID-AAAA");
  assert.equal(set.access?.baseUrl, "http://127.0.0.1:8384");
  assert.ok(set.client);
  assert.ok(r.ran.includes("/usr/local/bin/syncthing generate --no-port-probing --gui-user=ben"));

  s.state.down = true;
  const late = await ensureSyncthing({ ...base, run: r.run, start: true, waitMs: 100, startWith: async () => undefined });
  assert.equal(late.running, false);
  assert.match(late.error ?? "", /didn't answer in time/);
});
