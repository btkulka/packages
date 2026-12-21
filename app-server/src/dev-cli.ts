#!/usr/bin/env node
// app-server-dev <entry> [arguments]: an app's `npm run dev`, in place of `tsx watch <entry>`. See dev.ts.

import { superviseDev } from "./dev.js";

const [entry, ...args] = process.argv.slice(2);
if (!entry) {
  console.error("Usage: app-server-dev <server entry, e.g. server/main.ts> [arguments]");
  process.exit(2);
}
const runner = superviseDev({ entry, args });
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  void runner.stop().finally(() => process.exit(0));
};
// SIGBREAK is Ctrl+Break, how Benhäus stops a windowless server on Windows; SIGHUP a console window closing.
for (const s of ["SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"] as const) process.on(s, stop);
