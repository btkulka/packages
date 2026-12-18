// Syncthing on this machine: find it, install it (winget on Windows, Homebrew on a Mac), find its config, make one,
// and start it detached so it outlives the app that started it.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findExecutable, spawnDetached } from "@btkulka/proc-kit";
import { defaultRunner, lastLine, type Runner } from "./run.js";

export interface PlatformOptions {
  /** Default process.platform. */
  platform?: NodeJS.Platform;
  /** Default process.env. */
  env?: NodeJS.ProcessEnv;
  /** Runs the CLIs (tests). */
  run?: Runner;
  /** Stands in for fs.existsSync (tests). */
  exists?: (path: string) => boolean;
  /** Stands in for proc-kit's findExecutable, the PATH lookup (tests). */
  which?: (name: string) => string | null;
}

/** Where installers put syncthing, looked at before PATH: winget's Links folder, Homebrew's two prefixes. */
export function knownSyncthingPaths(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === "win32") return env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "syncthing.exe")] : [];
  if (platform === "darwin") return ["/opt/homebrew/bin/syncthing", "/usr/local/bin/syncthing"];
  return ["/usr/bin/syncthing", "/usr/local/bin/syncthing"];
}

/** The syncthing binary: SYNCTHING_BIN, else where an installer puts it, else PATH; undefined when it isn't installed. */
export function findSyncthing(options: Omit<PlatformOptions, "run"> = {}): string | undefined {
  const env = options.env ?? process.env;
  const exists = options.exists ?? existsSync;
  if (env.SYNCTHING_BIN && exists(env.SYNCTHING_BIN)) return env.SYNCTHING_BIN;
  for (const p of knownSyncthingPaths(options.platform, env)) if (exists(p)) return p;
  return (options.which ?? findExecutable)("syncthing") ?? undefined;
}

export interface InstallOptions extends PlatformOptions {
  /** How long the installer may take. Default 10 minutes. */
  timeoutMs?: number;
}

/**
 * Installs Syncthing: `winget install Syncthing.Syncthing` on Windows (silent, agreements accepted; "already
 * installed" counts), `brew install syncthing` on a Mac. Throws with the installer's last line when it fails, and on
 * any other system (use its package manager).
 */
export async function installSyncthing(options: InstallOptions = {}): Promise<void> {
  const platform = options.platform ?? process.platform;
  const run = options.run ?? defaultRunner;
  const exists = options.exists ?? existsSync;
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  if (platform === "win32") {
    const r = await run("winget", ["install", "--id", "Syncthing.Syncthing", "-e", "--silent", "--accept-source-agreements", "--accept-package-agreements", "--disable-interactivity"], { timeoutMs });
    if (!r.ok && !/already installed/i.test(r.stdout)) throw new Error(`winget couldn't install Syncthing: ${lastLine(r)}`);
    return;
  }
  if (platform === "darwin") {
    const brew = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].find(exists);
    if (!brew) throw new Error("Syncthing needs Homebrew to install (https://brew.sh), or install Syncthing yourself.");
    const r = await run(brew, ["install", "syncthing"], { timeoutMs });
    if (!r.ok) throw new Error(`Homebrew couldn't install Syncthing: ${lastLine(r)}`);
    return;
  }
  throw new Error("Install Syncthing with your package manager.");
}

/** Its config file, from `syncthing paths` (each system keeps it somewhere else); undefined when it doesn't say. */
export async function syncthingConfigPath(bin: string, options: Pick<PlatformOptions, "run"> = {}): Promise<string | undefined> {
  const r = await (options.run ?? defaultRunner)(bin, ["paths"]);
  const lines = r.stdout.split(/\r?\n/);
  const i = lines.findIndex((l) => /^Configuration file/i.test(l.trim()));
  return i >= 0 ? lines[i + 1]?.trim() || undefined : undefined;
}

/** Makes a config (and keys) where `syncthing paths` says: `syncthing generate --no-port-probing`, with a GUI user when given. */
export async function generateSyncthingConfig(bin: string, options: Pick<PlatformOptions, "run"> & { guiUser?: string } = {}): Promise<void> {
  const args = ["generate", "--no-port-probing", ...(options.guiUser ? [`--gui-user=${options.guiUser}`] : [])];
  const r = await (options.run ?? defaultRunner)(bin, args, { timeoutMs: 60_000 });
  if (!r.ok) throw new Error(`syncthing generate failed: ${lastLine(r)}`);
}

/** What talking to Syncthing's REST API takes: where its GUI listens and its API key. */
export interface SyncthingAccess {
  /** http(s)://<gui address>, 0.0.0.0 read as 127.0.0.1. */
  baseUrl: string;
  apiKey: string;
}

/** The REST address and API key from a config.xml's text; undefined when either is missing. */
export function parseSyncthingConfig(xml: string): SyncthingAccess | undefined {
  const gui = /<gui\b([^>]*)>([\s\S]*?)<\/gui>/.exec(xml);
  if (!gui) return undefined;
  const key = (/<apikey>([^<]+)<\/apikey>/.exec(gui[2]!) ?? /<apikey>([^<]+)<\/apikey>/.exec(xml))?.[1]?.trim();
  const addr = /<address>([^<]+)<\/address>/.exec(gui[2]!)?.[1]?.trim();
  if (!key || !addr) return undefined;
  const tls = /\btls="true"/.test(gui[1]!);
  const host = addr.replace(/^0\.0\.0\.0(?=:)/, "127.0.0.1").replace(/^\[::\](?=:)/, "[::1]");
  return { baseUrl: `${tls ? "https" : "http"}://${host}`, apiKey: key };
}

/** The REST address and API key from a config.xml on disk; undefined when it can't be read or lacks them. */
export function readSyncthingAccess(configFile: string): SyncthingAccess | undefined {
  try {
    return parseSyncthingConfig(readFileSync(configFile, "utf8"));
  } catch {
    return undefined;
  }
}

export interface StartOptions extends PlatformOptions {
  /** Windows: the scheduled task to run instead, when there is one (it runs Syncthing hidden at logon). Default "Syncthing"; null skips it. */
  windowsTask?: string | null;
  /** Its output, appended (proc-kit's spawnDetached `log`). Default none. */
  log?: string;
  /** Stands in for proc-kit's spawnDetached (tests). */
  spawn?: (command: string, args: string[], options: { log?: string }) => unknown;
}

/**
 * Starts Syncthing so it outlives this process: on Windows the logon task when it exists (`schtasks /Run`), else
 * `syncthing serve --no-browser` (with `--no-console` on Windows) detached. Returns how it started it.
 */
export async function startSyncthing(bin: string, options: StartOptions = {}): Promise<"task" | "spawned"> {
  const platform = options.platform ?? process.platform;
  const run = options.run ?? defaultRunner;
  const task = options.windowsTask === undefined ? "Syncthing" : options.windowsTask;
  if (platform === "win32" && task && (await run("schtasks", ["/Query", "/TN", task])).ok) {
    const r = await run("schtasks", ["/Run", "/TN", task]);
    if (r.ok) return "task";
  }
  (options.spawn ?? spawnDetached)(bin, ["serve", "--no-browser", ...(platform === "win32" ? ["--no-console"] : [])], { log: options.log });
  return "spawned";
}
