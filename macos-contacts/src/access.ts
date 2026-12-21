// Full Disk Access: what macOS asks of an app before it may read Contacts' or Messages' files.
//
// Both folders (~/Library/Application Support/AddressBook, ~/Library/Messages) sit behind macOS's
// privacy controls (TCC). The grant belongs to the app at the top of the launch chain, not to the
// process that opens the file: a server Benhäus started reads with Benhäus's grant, a script in
// VS Code's terminal with VS Code's. Without it, listing the folder fails with EPERM ("Operation
// not permitted") and SQLite says "authorization denied".

/** System Settings › Privacy & Security › Full Disk Access. Open it with `open <url>` or Electron's `shell.openExternal`. */
export const FULL_DISK_ACCESS_URL = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

const DENIED = /operation not permitted|authorization denied|permission denied|not authorized/i;

/**
 * Whether an error is macOS (or the file system) refusing access, as opposed to a missing or
 * broken file: EPERM or EACCES from `fs`, SQLite's "authorization denied" from either driver
 * (better-sqlite3's `SQLITE_AUTH`, node:sqlite's `errcode` 23), or the same words in a message.
 */
export function isPermissionError(e: unknown): boolean {
  if (typeof e === "string") return DENIED.test(e);
  if (!e || typeof e !== "object") return false;
  const { code, errcode, errstr, message } = e as { code?: unknown; errcode?: unknown; errstr?: unknown; message?: unknown };
  if (code === "EPERM" || code === "EACCES" || code === "SQLITE_AUTH" || errcode === 23) return true;
  return (typeof message === "string" && DENIED.test(message)) || (typeof errstr === "string" && DENIED.test(errstr));
}

// TERM_PROGRAM, as each terminal sets it for what runs inside.
const TERMINALS: Readonly<Record<string, string>> = {
  vscode: "Visual Studio Code",
  Apple_Terminal: "Terminal",
  "iTerm.app": "iTerm",
};

// __CFBundleIdentifier, which macOS sets for everything an app starts.
const BUNDLES: Readonly<Record<string, string>> = {
  "com.microsoft.VSCode": "Visual Studio Code",
  "com.apple.Terminal": "Terminal",
  "com.googlecode.iterm2": "iTerm",
};

/**
 * The app that needs Full Disk Access for this process to read protected files, by the name
 * System Settings lists it under, or `undefined` when it can't be told. A terminal names itself
 * in `TERM_PROGRAM`; a process Benhäus started (a tool's server, a Claude panel chat) carries
 * Benhäus's bundle id or its tool token.
 */
export function responsibleApp(env: Readonly<Record<string, string | undefined>> = process.env): string | undefined {
  const terminal = env.TERM_PROGRAM ? TERMINALS[env.TERM_PROGRAM] : undefined;
  if (terminal) return terminal;
  const bundle = env.__CFBundleIdentifier ?? "";
  if (env.BENHAUS_TOOL_TOKEN || /benhaus/i.test(bundle) || /^benhaus\//i.test(env.CLAUDE_AGENT_SDK_CLIENT_APP ?? "")) return "Benhäus";
  return BUNDLES[bundle];
}

/**
 * What to tell the person when access is refused: "Benhäus needs Full Disk Access to read
 * Contacts: …". `what` names the thing being read. macOS applies a new grant only to an app
 * started after it was given, hence the reopen.
 */
export function accessHint(what: string, env?: Readonly<Record<string, string | undefined>>): string {
  const app = responsibleApp(env) ?? "The app that started this process";
  return `${app} needs Full Disk Access to read ${what}: turn it on in System Settings › Privacy & Security › Full Disk Access, then quit and reopen it.`;
}
