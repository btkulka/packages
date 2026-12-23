import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { join } from "node:path";

function executable() {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  const candidates = [
    ...["ChatGPT", "Codex"].map(app => "/Applications/" + app + ".app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"),
    "/Applications/Codex.app/Contents/Resources/codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex",
    join(homedir(), ".local", "bin", "codex"),
  ];
  return candidates.find(existsSync) ?? "codex";
}

// All untyped data is local to the app-server wire protocol.
export type Wire = Record<string, any>;
export function rpc(bin = executable(), env: NodeJS.ProcessEnv = {}) {
  // On Windows npm installs the CLI as codex.cmd, which only starts through a shell; an .exe starts as it is.
  const shell = process.platform === "win32" && !/\.exe$/i.test(bin);
  const child = spawn(shell && /\s/.test(bin) ? `"${bin}"` : bin, ["app-server", "--listen", "stdio://"], {
    env: { ...process.env, ...env }, windowsHide: true, stdio: "pipe", shell,
  });
  child.stderr.resume();
  let seq = 0;
  let ended: Error | undefined;
  const pending = new Map<number, { finish(error?: Error, result?: Wire): void }>();
  const events = {
    notify: (_method: string, _params: Wire) => {},
    request: async (_method: string, _params: Wire, _id: string): Promise<Wire> => { throw new Error("Unsupported request"); },
    end: (_error: Error) => {},
  };
  function close(error = new Error("Codex disconnected.")) {
    if (ended) return;
    ended = error;
    for (const call of pending.values()) call.finish(error);
    events.end(error);
    child.stdin.end();
    child.kill();
  }
  child.once("error", e => close(new Error("Cannot start Codex. Install the Codex CLI or set CODEX_BIN. " + e.message)));
  child.once("close", () => close());
  child.stdin.on("error", close);
  child.stdout.on("error", close);
  function write(message: Wire) {
    if (!ended) child.stdin.write(JSON.stringify(message) + "\n");
  }
  function call(method: string, params: Wire = {}): Promise<Wire> {
    if (ended) return Promise.reject(ended);
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(new Error("Codex timed out during " + method)), 60_000);
      pending.set(id, { finish(error, result) {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(error);
        else resolve(result ?? {});
      } });
      write({ method, params, id });
    });
  }
  createInterface({ input: child.stdout }).on("line", line => {
    if (ended) return;
    try {
      const { method, id, params, result, error } = JSON.parse(line);
      if (!method) pending.get(id)?.finish(error ? new Error(error.message) : undefined, result);
      else if (id == null) events.notify(method, params ?? {});
      else void events.request(method, params ?? {}, String(id)).then(
        result => write({ id, result }),
        () => write({ id, error: { code: -32601, message: "Unsupported client request" } }),
      );
    } catch { close(new Error("Invalid response from Codex.")); }
  });
  async function initialize() {
    await call("initialize", { clientInfo: { name: "benhaus", title: "Benhäus", version: "0.1.0" } });
    write({ method: "initialized" });
  }
  return { call, events, initialize, close };
}
