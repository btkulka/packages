// Sign-in for Node and Electron main: a one-shot HTTP server on 127.0.0.1 catches Spotify's redirect, checks
// its state, exchanges the code and answers the browser tab with a page saying it can close. Spotify takes
// any port on a loopback address for PKCE as long as the path matches a registered loopback URI, so the
// app registers SPOTIFY_LOOPBACK_REDIRECT once and a busy port falls back to any free one.
// Node only (node:http): import it from "@btkulka/spotify-user/loopback", never from a page.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { FetchLike } from "@btkulka/http-kit";
import { SpotifyAuthError } from "./errors.js";
import { authorize, exchangeCode, readCallback, type SpotifyUserToken } from "./pkce.js";

export const SPOTIFY_LOOPBACK_HOST = "127.0.0.1";
export const SPOTIFY_LOOPBACK_PORT = 43117;
export const SPOTIFY_LOOPBACK_PATH = "/callback";
/** The redirect URI to add to the app on developer.spotify.com (Settings › Redirect URIs). */
export const SPOTIFY_LOOPBACK_REDIRECT = `http://${SPOTIFY_LOOPBACK_HOST}:${SPOTIFY_LOOPBACK_PORT}${SPOTIFY_LOOPBACK_PATH}`;

export interface LoopbackSignInOptions {
  clientId: string;
  /** Opens the authorize URL in the person's browser (Electron's shell.openExternal). */
  open: (url: string) => void | Promise<unknown>;
  scopes?: readonly string[];
  /** Default 43117; 0 asks for any free port. A busy port falls back to any free one. */
  port?: number;
  /** Default "/callback". Must match the registered redirect's path. */
  path?: string;
  /** Give up after this long. Default 300 000 (five minutes). */
  timeoutMs?: number;
  signal?: AbortSignal;
  showDialog?: boolean;
  fetch?: FetchLike;
  /** The page the browser tab shows: `ok` true when signed in, with the message to show. */
  page?: (result: { ok: boolean; message: string }) => string;
}

/** A small page in the browser tab after the redirect. */
export function loopbackPage({ ok, message }: { ok: boolean; message: string }): string {
  const esc = message.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  return `<!doctype html><html><head><meta charset="utf-8"><title>Spotify sign-in</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#f2f2f4;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:420px;padding:32px;text-align:center}h1{font-size:22px;margin:0 0 8px;color:${ok ? "#7fd99a" : "#f08a7e"}}p{margin:0;opacity:.75}
</style></head><body><main><h1>${ok ? "Signed in" : "Not signed in"}</h1><p>${esc}</p></main></body></html>`;
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.off("error", onError);
      const addr = server.address();
      resolve(typeof addr === "object" && addr ? addr.port : port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, SPOTIFY_LOOPBACK_HOST);
  });
}

/**
 * Opens Spotify's consent page and waits for the redirect. Resolves with the token (save it with the
 * client's setToken); rejects with SpotifyAuthError when the person says no, the state doesn't match, time
 * runs out or the signal fires.
 */
export async function signInWithLoopback(o: LoopbackSignInOptions): Promise<SpotifyUserToken> {
  const path = o.path ?? SPOTIFY_LOOPBACK_PATH;
  const page = o.page ?? loopbackPage;
  let settle: { resolve: (t: SpotifyUserToken) => void; reject: (e: unknown) => void } | undefined;
  const done = new Promise<SpotifyUserToken>((resolve, reject) => (settle = { resolve, reject }));
  done.catch(() => undefined); // awaited below; this only keeps an early rejection from counting as unhandled
  let pending: { verifier: string; state: string; redirectUri: string } | undefined;
  let handled = false;

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url ?? "/", `http://${SPOTIFY_LOOPBACK_HOST}`);
    if (req.method !== "GET" || reqUrl.pathname !== path || !pending) {
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
      return;
    }
    if (handled) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page({ ok: true, message: "This sign-in is already done. You can close this tab." }));
      return;
    }
    handled = true;
    const p = pending;
    void (async () => {
      try {
        const { code } = readCallback(reqUrl.toString(), p.state);
        const token = await exchangeCode({ clientId: o.clientId, code, verifier: p.verifier, redirectUri: p.redirectUri, fetch: o.fetch });
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(page({ ok: true, message: "You can close this tab and go back to the app." }));
        settle!.resolve(token);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(page({ ok: false, message }));
        settle!.reject(err);
      }
    })();
  });

  let port: number;
  try {
    port = await listen(server, o.port ?? SPOTIFY_LOOPBACK_PORT);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE" || o.port === 0) throw err;
    port = await listen(server, 0);
  }

  const timer = setTimeout(() => settle!.reject(new SpotifyAuthError("Spotify sign-in timed out; start again.", { kind: "timeout" })), o.timeoutMs ?? 300_000);
  const onAbort = () => settle!.reject(new SpotifyAuthError("Spotify sign-in was cancelled.", { kind: "aborted" }));
  o.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    if (o.signal?.aborted) throw new SpotifyAuthError("Spotify sign-in was cancelled.", { kind: "aborted" });
    const auth = await authorize({ clientId: o.clientId, redirectUri: `http://${SPOTIFY_LOOPBACK_HOST}:${port}${path}`, scopes: o.scopes, showDialog: o.showDialog });
    pending = auth;
    await o.open(auth.url);
    return await done;
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
    // Let the tab's answer go out before the socket closes.
    setTimeout(() => server.close(), 250).unref?.();
    server.closeIdleConnections?.();
  }
}
