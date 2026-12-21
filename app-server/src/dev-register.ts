// Loaded with --import in a server app-server-dev starts: registers dev-hooks.ts and passes the files it loads
// on to the runner over the process's message channel.

import { register } from "node:module";
import { MessageChannel } from "node:worker_threads";

if (typeof process.send === "function") {
  const { port1, port2 } = new MessageChannel();
  port1.on("message", (url: string) => {
    try {
      if (process.connected) process.send!({ type: "app-server:dep", url });
    } catch {
      /* the runner is gone */
    }
  });
  port1.unref();
  register("./dev-hooks.js", import.meta.url, { data: { port: port2 }, transferList: [port2] });
}
