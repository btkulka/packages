import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { superviseDev } from "./dev.js";

const dir = mkdtempSync(join(tmpdir(), "app-server-dev-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const RESTART = pathToFileURL(join(import.meta.dirname, "restart.js")).href;
const starts = () => (existsSync(join(dir, "starts.txt")) ? readFileSync(join(dir, "starts.txt"), "utf8").trim().split("\n").filter(Boolean) : []);
const stops = () => (existsSync(join(dir, "stops.txt")) ? readFileSync(join(dir, "stops.txt"), "utf8").trim().split("\n").filter(Boolean) : []);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await sleep(40);
  }
}

test("restarts when a file the server loads changes, after its job, and again after a crash", async () => {
  writeFileSync(join(dir, "dep.mjs"), "export const v = 1;\n");
  writeFileSync(join(dir, "other.mjs"), "export const v = 1;\n");
  // A server on the restart protocol: busy while busy.txt holds a time still ahead.
  writeFileSync(
    join(dir, "server.mjs"),
    `import { appendFileSync, existsSync, readFileSync, rmSync } from "node:fs";
import { answerDevRunner } from ${JSON.stringify(RESTART)};
import "./dep.mjs";
appendFileSync("starts.txt", process.pid + "\\n");
const busy = () => { try { return Date.now() < Number(readFileSync("busy.txt", "utf8")) ? "a job" : null; } catch { return null; } };
const log = { info() {}, warn() {}, error() {} };
answerDevRunner({ name: "test", log, busy, close: async () => appendFileSync("stops.txt", process.pid + "\\n") });
// block.txt: a second of synchronous work (a big write), so a restart message waits to be read.
setInterval(() => {
  if (!existsSync("block.txt")) return;
  rmSync("block.txt");
  const end = Date.now() + 1000;
  while (Date.now() < end);
}, 20);
`,
  );
  const lines: string[] = [];
  const runner = superviseDev({ entry: "server.mjs", cwd: dir, nodeArgs: [], log: (l) => lines.push(l), debounceMs: 50, graceMs: 300 });
  try {
    await until("the first start", () => starts().length === 1);
    await sleep(300); // its files reported and watched

    writeFileSync(join(dir, "dep.mjs"), "export const v = 2;\n");
    await until("a restart for dep.mjs", () => starts().length === 2);
    assert.equal(stops().length, 1, "the old copy closed (onClose ran) before the new one started");
    assert.ok(lines.some((l) => l.includes("dep.mjs changed")));

    // A file the server doesn't load changes nothing.
    await sleep(300);
    writeFileSync(join(dir, "other.mjs"), "export const v = 2;\n");
    await sleep(600);
    assert.equal(starts().length, 2);

    // Busy: the restart waits for the job.
    writeFileSync(join(dir, "busy.txt"), String(Date.now() + 1500));
    writeFileSync(join(dir, "dep.mjs"), "export const v = 3;\n");
    await until("the wait to be said", () => lines.some((l) => l.includes("waits for: a job")));
    await sleep(700);
    assert.equal(starts().length, 2, "no restart while the job runs");
    await until("the restart after the job", () => starts().length === 3);

    // Blocked past the grace: a server on the protocol is never stopped for answering late.
    writeFileSync(join(dir, "block.txt"), "");
    await until("the block to start", () => !existsSync(join(dir, "block.txt")));
    writeFileSync(join(dir, "dep.mjs"), "export const v = 4;\n");
    await until("the restart after the block", () => starts().length === 4);
    assert.equal(stops().length, 3, "it closed itself: not killed");

    // A crash: started again after a pause.
    process.kill(Number(starts()[3]));
    await until("the start after the crash", () => starts().length === 5, 5000);
    assert.ok(lines.some((l) => l.includes("the server stopped")));
  } finally {
    await runner.stop();
  }
  assert.equal(stops().length, 4, "stop closes the server too");
});
