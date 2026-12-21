import assert from "node:assert/strict";
import { test } from "node:test";
import { FULL_DISK_ACCESS_URL, accessHint, isPermissionError, responsibleApp } from "./access.js";

test("isPermissionError knows macOS's refusals from fs and from SQLite", () => {
  // fs.readdirSync on a protected folder
  assert.equal(isPermissionError(Object.assign(new Error("EPERM: operation not permitted, scandir '/Users/x/Library/Messages'"), { code: "EPERM" })), true);
  assert.equal(isPermissionError(Object.assign(new Error("EACCES: permission denied, open 'x'"), { code: "EACCES" })), true);
  // better-sqlite3
  assert.equal(isPermissionError(Object.assign(new Error("authorization denied"), { code: "SQLITE_AUTH" })), true);
  // node:sqlite
  assert.equal(isPermissionError(Object.assign(new Error("authorization denied"), { code: "ERR_SQLITE_ERROR", errcode: 23, errstr: "authorization denied" })), true);
  // imessage-exporter's own words
  assert.equal(isPermissionError("Unable to access `/Users/x/Library/Messages/chat.db`: Operation not permitted (os error 1)"), true);
});

test("isPermissionError leaves other failures alone", () => {
  assert.equal(isPermissionError(Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" })), false);
  assert.equal(isPermissionError(Object.assign(new Error("SQLite database not found: x"), { code: "SQLITE_CANTOPEN" })), false);
  assert.equal(isPermissionError(new Error("file is not a database")), false);
  assert.equal(isPermissionError(undefined), false);
  assert.equal(isPermissionError(null), false);
  assert.equal(isPermissionError(42), false);
});

test("responsibleApp names the terminal a process runs in", () => {
  assert.equal(responsibleApp({ TERM_PROGRAM: "vscode" }), "Visual Studio Code");
  assert.equal(responsibleApp({ TERM_PROGRAM: "Apple_Terminal" }), "Terminal");
  assert.equal(responsibleApp({ TERM_PROGRAM: "iTerm.app" }), "iTerm");
});

test("responsibleApp names Benhäus for what it launched", () => {
  assert.equal(responsibleApp({ __CFBundleIdentifier: "com.btkulka.benhaus" }), "Benhäus");
  assert.equal(responsibleApp({ BENHAUS_TOOL_TOKEN: "t" }), "Benhäus");
  assert.equal(responsibleApp({ TERM_PROGRAM: "", CLAUDE_AGENT_SDK_CLIENT_APP: "benhaus/0.1.0" }), "Benhäus");
  // A terminal opened from inside it is still the terminal's own grant.
  assert.equal(responsibleApp({ TERM_PROGRAM: "vscode", __CFBundleIdentifier: "com.microsoft.VSCode", BENHAUS_TOOL_TOKEN: "t" }), "Visual Studio Code");
});

test("responsibleApp falls back to the bundle id, then to nothing", () => {
  assert.equal(responsibleApp({ __CFBundleIdentifier: "com.microsoft.VSCode" }), "Visual Studio Code");
  assert.equal(responsibleApp({ __CFBundleIdentifier: "com.example.unknown" }), undefined);
  assert.equal(responsibleApp({}), undefined);
});

test("accessHint names the app and where the switch is", () => {
  assert.match(accessHint("Contacts", { TERM_PROGRAM: "Apple_Terminal" }), /^Terminal needs Full Disk Access to read Contacts: .*Privacy & Security › Full Disk Access/);
  assert.match(accessHint("Messages", {}), /^The app that started this process needs Full Disk Access to read Messages/);
  assert.match(FULL_DISK_ACCESS_URL, /^x-apple\.systempreferences:.*Privacy_AllFiles$/);
});
