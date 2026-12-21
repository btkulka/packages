// The server's side of app-server-dev (dev.ts). A change to the server's code asks it to restart: it waits until
// the app says it is idle (no job running or queued), then closes as it does on a signal (onClose: the database,
// the loops) and exits, and the runner starts a fresh copy. A stop closes it now, and so does losing the runner
// (killed with no chance to say so), so a server is never left behind on its own.

import type { Logger } from "./log.js";

/** What a running server is doing that a restart for a code change waits for (a job's label), or nothing. */
export type BusyCheck = () => string | null | undefined | false;

export interface DevRunnerHooks {
  name: string;
  log: Logger;
  busy?: BusyCheck;
  /** Closes the server (startApp's own close). */
  close: () => Promise<void>;
}

type Message = { type?: unknown };

/** True when this process was started by app-server-dev, with its message channel. */
export const underDevRunner = (): boolean => process.env.APP_SERVER_DEV === "1" && typeof process.send === "function";

/** Answers app-server-dev's restart and stop. Does nothing in a process it didn't start. */
export function answerDevRunner(o: DevRunnerHooks): void {
  if (!underDevRunner()) return;
  let leaving = false;
  let waiting = false;

  const send = (m: Record<string, unknown>) => {
    try {
      if (process.connected) process.send!(m);
    } catch {
      /* the runner is gone; "disconnect" closes us */
    }
  };
  const leave = (why: string) => {
    if (leaving) return;
    leaving = true;
    o.log.info(`${o.name}: ${why}`);
    void o
      .close()
      .catch((e) => o.log.error(`${o.name}: while stopping:`, e))
      .finally(() => setTimeout(() => process.exit(0), 300).unref());
  };
  const busyNow = (): string | null => {
    try {
      return o.busy?.() || null;
    } catch {
      return null;
    }
  };

  async function restartWhenIdle(): Promise<void> {
    if (leaving || waiting) return;
    waiting = true;
    let said: string | null = null;
    for (let b = busyNow(); b; b = busyNow()) {
      if (b !== said) {
        said = b;
        send({ type: "app-server:waiting", for: b });
        o.log.info(`${o.name}: restarting for a code change once this is done: ${b}`);
      }
      await new Promise((r) => setTimeout(r, 500));
      if (leaving) return;
    }
    send({ type: "app-server:restarting" });
    leave("restarting for a code change");
  }

  // Said first, so the runner knows to wait for this copy however long it's busy (a long synchronous write can
  // keep the message below from being read for a while) rather than stop it for not answering.
  send({ type: "app-server:hello" });
  process.on("message", (m: Message) => {
    if (!m || typeof m !== "object") return;
    if (m.type === "app-server:restart") void restartWhenIdle();
    else if (m.type === "app-server:stop") leave("stopping");
  });
  process.on("disconnect", () => leave("the dev runner went away, stopping"));
}
