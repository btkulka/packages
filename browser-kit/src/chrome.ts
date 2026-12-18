// Finding the installed Google Chrome and starting it with a DevTools port and a profile of its own.
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { findExecutable, isAlive, killTree, pidsOnPort, waitFor, waitForPortFree } from "@btkulka/proc-kit";
import { connectCdp } from "./cdp.js";
import { devToolsEndpoint, discoverDevTools, waitForDevTools, type DevToolsInfo, type FetchLike } from "./devtools.js";

type Env = Record<string, string | undefined>;

/**
 * Where Chrome is installed, per platform: the union of the paths Ben's apps looked in. Paths under the user's
 * folders are filled from the environment (LOCALAPPDATA, HOME) by `chromeCandidates`.
 */
export function chromeCandidates(opts: { platform?: NodeJS.Platform; env?: Env; edge?: boolean; chromium?: boolean } = {}): string[] {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const out: string[] = [];
  if (platform === "win32") {
    const pf = env.ProgramFiles || env.PROGRAMFILES || "C:\\Program Files";
    const pf86 = env["ProgramFiles(x86)"] || env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
    out.push(join(pf, "Google", "Chrome", "Application", "chrome.exe"), join(pf86, "Google", "Chrome", "Application", "chrome.exe"));
    if (env.LOCALAPPDATA) out.push(join(env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"));
    if (opts.chromium !== false && env.LOCALAPPDATA) out.push(join(env.LOCALAPPDATA, "Chromium", "Application", "chrome.exe"));
    if (opts.edge) out.push(join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"), join(pf, "Microsoft", "Edge", "Application", "msedge.exe"));
  } else if (platform === "darwin") {
    out.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    if (env.HOME) out.push(join(env.HOME, "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"));
    if (opts.chromium !== false) out.push("/Applications/Chromium.app/Contents/MacOS/Chromium");
    if (opts.edge) out.push("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
  } else {
    out.push("/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome");
    if (opts.chromium !== false) out.push("/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium");
    if (opts.edge) out.push("/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable");
  }
  return out;
}

export interface FindChromeOptions {
  /** A path the app already has (its own setting or env var). Used when it exists. */
  override?: string | null;
  /** Environment variables naming the binary, checked in order. Default CHROME_PATH, then CHROME. */
  envVars?: string[];
  env?: Env;
  platform?: NodeJS.Platform;
  /** Look on PATH too (chrome, google-chrome, chromium…). Default true. */
  path?: boolean;
  /** Accept Microsoft Edge when no Chrome is found. Default false. */
  edge?: boolean;
  /** Accept Chromium. Default true. */
  chromium?: boolean;
  /** Replaces the file-exists check, for tests. */
  exists?: (path: string) => boolean;
}

/** The Chrome binary to run: the override, an env var, the usual install paths, then PATH. Null when none. */
export function findChrome(opts: FindChromeOptions = {}): string | null {
  const env = opts.env ?? process.env;
  const exists = opts.exists ?? existsSync;
  if (opts.override && exists(opts.override)) return opts.override;
  for (const name of opts.envVars ?? ["CHROME_PATH", "CHROME"]) {
    const v = env[name];
    if (v && exists(v)) return v;
  }
  const platform = opts.platform ?? process.platform;
  const hit = chromeCandidates({ platform, env, edge: opts.edge, chromium: opts.chromium }).find((p) => exists(p));
  if (hit) return hit;
  if (opts.path !== false && !opts.exists) {
    const names = platform === "win32" ? ["chrome"] : ["google-chrome", "google-chrome-stable", "chrome"];
    if (opts.chromium !== false) names.push("chromium", "chromium-browser");
    if (opts.edge) names.push(platform === "win32" ? "msedge" : "microsoft-edge");
    for (const n of names) {
      const p = findExecutable(n);
      if (p) return p;
    }
  }
  return null;
}

export interface LaunchChromeOptions {
  /** The profile folder. Created when missing. Chrome locks it: one running Chrome per profile. */
  userDataDir: string;
  /** DevTools port. Default 9222. */
  port?: number;
  /** The binary. Default `findChrome()`. */
  executablePath?: string;
  /** Pages to open. Default about:blank. */
  urls?: string[];
  /** More flags. */
  args?: string[];
  /** `--headless=new`. */
  headless?: boolean;
  /** `--new-window`. Default true. */
  newWindow?: boolean;
  /** Outlive this process (detached, stdio ignored, unref'd). Default true. */
  detached?: boolean;
  /** Wait this long for DevTools to answer. Default 15000; 0 returns at once. */
  waitMs?: number;
  host?: string;
  fetch?: FetchLike;
  /** Refuse (ProfileInUseError) when another Chrome holds the profile. Default true. */
  checkProfile?: boolean;
  /** Replaces child_process.spawn, for tests. */
  spawn?: (command: string, args: string[], options: SpawnOptions) => ChildProcess;
}

export interface LaunchedChrome {
  pid: number | undefined;
  port: number;
  /** http://127.0.0.1:<port> */
  endpoint: string;
  /** What /json/version said, or null when it didn't answer in `waitMs` (or `waitMs` was 0). */
  devtools: DevToolsInfo | null;
  executablePath: string;
  args: string[];
  child: ChildProcess;
}

/** The flags `launchChrome` passes, in order. */
export function chromeArgs(opts: Pick<LaunchChromeOptions, "port" | "userDataDir" | "urls" | "args" | "headless" | "newWindow">): string[] {
  const args = [
    `--remote-debugging-port=${opts.port ?? 9222}`,
    `--user-data-dir=${opts.userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
  ];
  if (opts.headless) args.push("--headless=new", "--disable-gpu");
  if (opts.newWindow !== false && !opts.headless) args.push("--new-window");
  args.push(...(opts.args ?? []));
  args.push(...(opts.urls?.length ? opts.urls : ["about:blank"]));
  return args;
}

/** Whether a running Chrome holds the profile folder, and its pid when that can be told. */
export interface ProfileLock {
  /** The holder's pid (POSIX, from the SingletonLock link); null on Windows, where the lock file names none. */
  pid: number | null;
}

/**
 * Is a live Chrome running on this profile? Chrome won't open a profile another Chrome holds: it hands the
 * request to that one and exits, which looks like a browser that closed at once. POSIX: the SingletonLock
 * symlink names "<host>-<pid>" and the pid is checked alive (a crash leaves a stale one). Windows: the
 * profile's `lockfile` is held open without sharing while Chrome runs, so opening it fails. Null when free.
 */
export function profileInUse(userDataDir: string, opts: { platform?: NodeJS.Platform } = {}): ProfileLock | null {
  const platform = opts.platform ?? process.platform;
  if (platform === "win32") {
    const file = join(userDataDir, "lockfile");
    if (!existsSync(file)) return null;
    try {
      closeSync(openSync(file, "r+"));
      return null;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      return code === "EBUSY" || code === "EPERM" || code === "EACCES" ? { pid: null } : null;
    }
  }
  let target: string;
  try {
    target = readlinkSync(join(userDataDir, "SingletonLock"));
  } catch {
    return null;
  }
  const pid = Number(target.slice(target.lastIndexOf("-") + 1));
  if (!Number.isInteger(pid) || pid <= 0) return null;
  // EPERM: alive, just not ours to signal (isAlive says so). ESRCH: a stale lock from a crash.
  return isAlive(pid) ? { pid } : null;
}

/** The error for a profile another Chrome holds. */
export class ProfileInUseError extends Error {
  readonly userDataDir: string;
  readonly pid: number | null;
  constructor(userDataDir: string, pid: number | null) {
    super(
      `The Chrome profile at ${userDataDir} is already open in another Chrome${pid ? ` (pid ${pid})` : ""}, one started without this DevTools port. Close that window, then try again.`,
    );
    this.name = "ProfileInUseError";
    this.userDataDir = userDataDir;
    this.pid = pid;
  }
}

/** Start Chrome on a profile with a DevTools port, and (by default) wait until DevTools answers. */
export async function launchChrome(opts: LaunchChromeOptions): Promise<LaunchedChrome> {
  const executablePath = opts.executablePath ?? findChrome();
  if (!executablePath) throw new Error("Chrome was not found in the usual places. Set CHROME_PATH to the Chrome binary, or pass executablePath.");
  const port = opts.port ?? 9222;
  mkdirSync(opts.userDataDir, { recursive: true });
  if (opts.checkProfile !== false) {
    const held = profileInUse(opts.userDataDir);
    if (held) throw new ProfileInUseError(opts.userDataDir, held.pid);
  }
  const args = chromeArgs({ ...opts, port });
  const detached = opts.detached !== false;
  const child = (opts.spawn ?? nodeSpawn)(executablePath, args, detached ? { detached: true, stdio: "ignore", windowsHide: false } : { stdio: "ignore" });
  if (detached) child.unref();
  const endpoint = devToolsEndpoint(port, opts.host);
  const waitMs = opts.waitMs ?? 15_000;
  const devtools = waitMs > 0 ? await waitForDevTools(endpoint, { waitMs, fetch: opts.fetch }) : null;
  return { pid: child.pid, port, endpoint, devtools, executablePath, args, child };
}

export interface EnsureChromeOptions extends LaunchChromeOptions {}

/** The Chrome already answering on the port, or a new one started with `launchChrome`. */
export async function ensureChrome(opts: EnsureChromeOptions): Promise<{ started: boolean; endpoint: string; devtools: DevToolsInfo | null; launched?: LaunchedChrome }> {
  const endpoint = devToolsEndpoint(opts.port ?? 9222, opts.host);
  const found = await discoverDevTools(endpoint, { fetch: opts.fetch });
  if (found) return { started: false, endpoint, devtools: found };
  const launched = await launchChrome(opts);
  return { started: true, endpoint, devtools: launched.devtools, launched };
}

export interface CloseChromeOptions {
  /** How long the browser has to quit after Browser.close before its tree is killed. Default 5000. */
  graceMs?: number;
  fetch?: FetchLike;
  host?: string;
}

/**
 * Quit the Chrome on a DevTools port: Browser.close first (it saves the profile, sign-ins included), then,
 * when the port is still held after `graceMs`, kill the tree of whatever holds it. True when the port is free
 * after. A pid (launchChrome's) is killed as a tree when nothing answers on the port.
 */
export async function closeChrome(target: number | { port: number; pid?: number }, opts: CloseChromeOptions = {}): Promise<boolean> {
  const port = typeof target === "number" ? target : target.port;
  const pid = typeof target === "number" ? undefined : target.pid;
  const graceMs = opts.graceMs ?? 5000;
  const found = await discoverDevTools(devToolsEndpoint(port, opts.host), { fetch: opts.fetch });
  if (found) {
    try {
      const conn = connectCdp(found.wsUrl, { commandTimeoutMs: 3000 });
      await conn.open;
      await conn.send("Browser.close").catch(() => {});
      conn.close();
    } catch {
      /* not answering on the socket: killed below */
    }
    // The port goes before the process does; a profile folder is only free to delete once it has exited.
    const exited = () => (pid ? waitFor(() => !isAlive(pid), { timeoutMs: graceMs }) : Promise.resolve(true));
    if ((await waitForPortFree(port, { timeoutMs: graceMs })) && (await exited())) return true;
    for (const holder of await pidsOnPort(port)) await killTree(holder);
    if (pid && isAlive(pid)) await killTree(pid);
    return waitForPortFree(port, { timeoutMs: 3000 });
  }
  if (pid && isAlive(pid)) await killTree(pid, { graceMs: Math.min(graceMs, 2000) });
  return true;
}
