import { execFile } from "node:child_process";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer as createPlain, type IncomingMessage, type RequestListener } from "node:http";
import { createServer as createSecure } from "node:https";
import { createServer as createListener, type Server as Listener, type Socket } from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";

// HTTPS on the tailnet, with Tailscale's certificate for this machine's MagicDNS name (zagreus.<tailnet>.ts.net).
// A phone's browser gives a page a secure context (a service worker, so the page opens with the PC asleep; the
// microphone; wake lock) only over HTTPS, which http://100.x.y.z isn't. `tailscale cert` hands back the certificate
// tailscaled keeps (Let's Encrypt, 90 days, renewed before it runs out); it needs HTTPS certificates enabled for the
// tailnet (admin console › DNS › HTTPS Certificates), which puts the machines' names in the public certificate logs.
//
// serveBoth answers both on one port: a connection that opens with a TLS handshake is served HTTPS, anything else
// plain HTTP as before, so another machine's data-sync and links sent before keep working at Tailscale's address.
// WireGuard already encrypts both; HTTPS is for the browser. Benhäus's phone remote does the same (remoteTls.ts).

export interface TailnetCert {
  host: string;
  /** PEM: the certificate and its chain. */
  cert: string;
  /** PEM. */
  key: string;
  /** ISO time it runs out. */
  expires: string;
  fingerprint: string;
}

const NOT_RUNNING = "Tailscale isn't running on this computer.";
const HTTPS_OFF = "HTTPS certificates aren't enabled for this tailnet: in Tailscale's admin console, DNS › HTTPS Certificates › Enable HTTPS.";

/** The tailscale command: Program Files' on Windows, else whatever is on the PATH. */
export function tailscaleExe(): string {
  if (process.platform === "win32") {
    const known = join(process.env.ProgramFiles ?? "C:\\Program Files", "Tailscale", "tailscale.exe");
    if (existsSync(known)) return known;
  }
  return "tailscale";
}

/** This machine's MagicDNS name from `tailscale status --json`, and why the tailnet won't give it a certificate when it won't. */
export function certDomain(json: string): { host?: string; why?: string } {
  let s: { BackendState?: string; Self?: { DNSName?: string }; CertDomains?: string[] | null; CurrentTailnet?: { MagicDNSEnabled?: boolean } };
  try {
    s = JSON.parse(json);
  } catch {
    return { why: NOT_RUNNING };
  }
  const host = String(s.Self?.DNSName ?? "").replace(/\.$/, "").toLowerCase() || undefined;
  if (s.BackendState === "NeedsLogin" || s.BackendState === "NeedsMachineAuth") return { host, why: "Tailscale isn't signed in on this computer." };
  if (s.BackendState !== "Running") return { host, why: s.BackendState ? `Tailscale isn't running on this computer (${s.BackendState}).` : NOT_RUNNING };
  if (!host || s.CurrentTailnet?.MagicDNSEnabled === false) return { why: "MagicDNS is off for this tailnet: turn it on in Tailscale's admin console › DNS." };
  if (!(s.CertDomains ?? []).some((d) => d.toLowerCase().replace(/\.$/, "") === host)) return { host, why: HTTPS_OFF };
  return { host };
}

/** What a failed `tailscale cert` said, as a reason. */
export function certFailure(text: string): string {
  if (/does not support getting TLS certs|https.{0,40}not enabled/i.test(text)) return HTTPS_OFF;
  if (/failed to connect to local tailscaled|doesn't appear to be running/i.test(text)) return NOT_RUNNING;
  const line = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  return `tailscale cert didn't give a certificate${line ? `: ${line}` : "."}`;
}

/** `tailscale cert --cert-file - --key-file -` writes both to stdout: the certificates (the chain), then the key. */
export function splitPem(text: string): { cert: string; key: string } | undefined {
  const certs = text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  const key = /-----BEGIN ([A-Z ]*)PRIVATE KEY-----[\s\S]+?-----END \1PRIVATE KEY-----/.exec(text)?.[0];
  return certs && key ? { cert: `${certs.join("\n")}\n`, key: `${key}\n` } : undefined;
}

/** A certificate and its key as served: only one for `host`, still valid, whose key is its own. */
export function certFor(host: string, cert: string, key: string): TailnetCert | undefined {
  try {
    const x = new X509Certificate(cert);
    const expires = new Date(x.validTo).toISOString();
    if (Date.parse(expires) <= Date.now() || !x.checkHost(host) || !x.checkPrivateKey(createPrivateKey(key))) return undefined;
    return { host, cert, key, expires, fingerprint: x.fingerprint256 };
  } catch {
    return undefined;
  }
}

type Ran = { ok: boolean; out: string; err: string; missing: boolean };
const run = (exe: string, args: string[], timeout: number) =>
  new Promise<Ran>((done) =>
    execFile(exe, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (e, out, err) =>
      done({ ok: !e, out: String(out ?? ""), err: String(err || e?.message || ""), missing: (e as NodeJS.ErrnoException | null)?.code === "ENOENT" }),
    ),
  );

/** This machine's certificate from Tailscale, kept in memory only, or what was in the way. */
export async function tailnetCert(o: { exe?: string } = {}): Promise<TailnetCert | string> {
  const exe = o.exe ?? tailscaleExe();
  const st = await run(exe, ["status", "--json", "--peers=false"], 15_000);
  if (st.missing) return "Tailscale isn't installed on this computer.";
  const d = certDomain(st.ok ? st.out : "");
  if (!d.host || d.why) return d.why ?? NOT_RUNNING;
  // The first one can take a while: Let's Encrypt checks a DNS record Tailscale sets.
  const r = await run(exe, ["cert", "--cert-file", "-", "--key-file", "-", d.host], 180_000);
  if (!r.ok) return certFailure(`${r.err}\n${r.out}`);
  const pem = splitPem(r.out);
  return (pem && certFor(d.host, pem.cert, pem.key)) ?? "tailscale cert gave a certificate that couldn't be used.";
}

/* ------------------------------------------------------- both on one port */

/** A server answering HTTP and HTTPS on one port (serveBoth). */
export interface Dual {
  /** What listens: listen() and its errors are this one's. */
  net: Listener;
  /** Serves this certificate to new connections from now on; none, and a TLS handshake is closed as a plain server would. */
  setCertificate(c: Pick<TailnetCert, "cert" | "key"> | undefined): void;
  /** Stops listening and ends every connection now (open streams, websockets, handshakes half made); `done` once it's closed. */
  close(done?: () => void): void;
}

/** A TLS record's first byte when it's a handshake: a browser's ClientHello. */
const HANDSHAKE = 0x16;

/** HTTP and HTTPS on one port: each connection's first byte says which. `onUpgrade` takes websockets on either. */
export function serveBoth(onRequest: RequestListener, onUpgrade?: (req: IncomingMessage, socket: Duplex, head: Buffer) => void, cert?: Pick<TailnetCert, "cert" | "key">): Dual {
  let on = Boolean(cert);
  const plain = createPlain(onRequest);
  const secure = createSecure(cert ? { key: cert.key, cert: cert.cert } : {}, onRequest);
  if (onUpgrade) for (const s of [plain, secure]) s.on("upgrade", onUpgrade);
  // A handshake that fails (a browser that doesn't trust the name it asked for, a scan) ends that socket, nothing more.
  secure.on("tlsClientError", (_e, socket) => socket.destroy());
  // Neither half listens itself (the connections are handed to them), so their header and request time limits are
  // started as a listening server's are.
  plain.emit("listening");
  secure.emit("listening");
  const sockets = new Set<Socket>();
  const route = (socket: Socket, idle: () => void) => {
    const first = socket.read(1) as Buffer | null;
    // Nothing yet: wait for it. One closed before it said anything closes here too (it isn't half-open until routed).
    if (first === null) return void socket.once("readable", () => route(socket, idle));
    socket.unshift(first);
    socket.setTimeout(0);
    socket.off("timeout", idle);
    if (first[0] !== HANDSHAKE) {
      // As http's own listener has it: a response can still go after the browser half-closes.
      socket.allowHalfOpen = true;
      return void plain.emit("connection", socket);
    }
    if (!on) return void socket.destroy();
    secure.emit("connection", socket);
  };
  const net = createListener({ noDelay: true }, (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    // Node lets go of a socket's errors until a server takes it.
    socket.on("error", () => socket.destroy());
    // One that says nothing (a browser's spare connection) goes after a minute; once it has, http's own limits hold.
    const idle = () => socket.destroy();
    socket.setTimeout(60_000, idle);
    route(socket, idle);
  });
  return {
    net,
    setCertificate(c) {
      on = Boolean(c);
      if (c) secure.setSecureContext({ key: c.key, cert: c.cert });
    },
    close(done) {
      net.close(() => done?.());
      for (const s of sockets) s.destroy();
      // Their time-limit timers.
      plain.close();
      secure.close();
    },
  };
}
