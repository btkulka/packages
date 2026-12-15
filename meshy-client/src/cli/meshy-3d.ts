#!/usr/bin/env node
// meshy-3d: the CLI's entry. Node-only; `meshy-3d --help` for usage (src/cli/run.ts).
// Ctrl+C starts no new tasks and waits for the running ones (they're already paid for) to finish and be saved; a
// second Ctrl+C quits at once, and the next run picks those tasks up from <out>/.meshy/ without paying again.

import { runRigOrAnimate } from "./rig.js";
import { runText } from "./text.js";
import { runMeshy, type MeshyCliIo } from "./run.js";

const controller = new AbortController();
let stops = 0;
process.on("SIGINT", () => {
  if (++stops > 1) process.exit(130);
  process.stderr.write("\nNo new tasks; waiting for the running ones (already paid for). Ctrl+C again to quit now (the next run picks them up).\n");
  controller.abort();
});

const argv = process.argv.slice(2);
const sub = argv[0] === "rig" || argv[0] === "animate" ? argv[0] : undefined;
const io: MeshyCliIo = {
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
  signal: controller.signal,
};
(argv[0] === "text" ? runText(argv.slice(1), io) : sub ? runRigOrAnimate(sub, argv.slice(1), io) : runMeshy(argv, io)).then(
  (code) => {
    process.exitCode = stops ? 130 : code;
  },
  (err: unknown) => {
    process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
    process.exitCode = 1;
  },
);
