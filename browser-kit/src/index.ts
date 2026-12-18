// @btkulka/browser-kit: drive a signed-in automation Chrome. Find it, launch it on a profile with a DevTools
// port (or find the one already running), talk to it over a small DevTools client, and hand the app's own
// Playwright a context on it. The DevTools endpoint a host serves from its own pages is in
// "@btkulka/browser-kit/endpoint" (it needs `ws`).
export * from "./devtools.js";
export * from "./cdp.js";
export * from "./connect.js";
export * from "./chrome.js";
export * from "./page.js";
export * from "./playwright.js";
export * from "./site.js";
