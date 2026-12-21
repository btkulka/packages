// Module hooks for a server run by app-server-dev (registered by dev-register.ts, run on Node's hooks thread):
// every file the server loads outside node_modules is told to the runner, so a change to one of them restarts
// it, as under tsx watch, and a change to anything else doesn't. Linked packages (file:../packages/x) load from
// their real folders, so rebuilding one restarts the server too.

import type { MessagePort } from "node:worker_threads";

let port: MessagePort | undefined;

export function initialize(data: { port?: MessagePort } | undefined): void {
  port = data?.port;
}

type NextLoad = (url: string, context: unknown) => unknown;

export function load(url: string, context: unknown, next: NextLoad): unknown {
  // Said before it loads, so a file that fails to (a syntax error mid-edit) is watched too and fixing it restarts.
  if (url.startsWith("file:") && !url.includes("/node_modules/")) port?.postMessage(url.split("?")[0]);
  return next(url, context);
}
