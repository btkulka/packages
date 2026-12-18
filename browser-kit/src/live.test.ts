// Against a real Chrome, only when asked: BROWSER_KIT_LIVE=1 npm test. Launches the installed Chrome headless on
// a throwaway profile and port (BROWSER_KIT_PORT, default 9399), drives a tab, then quits it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { closeChrome, connectChrome, evaluate, findChrome, launchChrome, navigate, withTab } from "./index.js";

const live = process.env.BROWSER_KIT_LIVE === "1";

describe("live Chrome", { skip: live ? false : "set BROWSER_KIT_LIVE=1 to run against a real Chrome" }, () => {
  it("launches, drives a tab and quits", async () => {
    const chrome = findChrome();
    assert.ok(chrome, "no Chrome installed");
    const port = Number(process.env.BROWSER_KIT_PORT) || 9399;
    const dir = mkdtempSync(join(tmpdir(), "browser-kit-live-"));
    const launched = await launchChrome({ userDataDir: dir, port, headless: true });
    try {
      assert.ok(launched.devtools, "DevTools never answered");
      const { connection } = await connectChrome(port);
      try {
        const title = await withTab(connection, async (tab) => {
          await navigate(tab.session, "data:text/html,<title>browser-kit</title><p>hi</p>");
          return evaluate<string>(tab.session, "document.title");
        });
        assert.equal(title, "browser-kit");
      } finally {
        connection.close();
      }
    } finally {
      assert.equal(await closeChrome(launched), true);
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
});
