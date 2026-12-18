import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { certDomain, certFailure, certFor, serveBoth, splitPem, type Dual } from "./tls.js";

// Tailscale's certificate and HTTPS beside HTTP on one port, with a throwaway self-signed certificate made here
// (as Benhäus's remote tests do), so no openssl and no Tailscale. Every key is fake.

const HOST = "zagreus.example-tailnet.ts.net";

const len = (n: number) => {
  if (n < 0x80) return Buffer.from([n]);
  const b: number[] = [];
  for (let x = n; x > 0; x >>= 8) b.unshift(x & 0xff);
  return Buffer.from([0x80 | b.length, ...b]);
};
const tlv = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...parts: Buffer[]) => tlv(0x30, ...parts);
const oid = (hex: string) => tlv(0x06, Buffer.from(hex, "hex"));
const ECDSA_SHA256 = seq(oid("2a8648ce3d040302"));
const name = (cn: string) => seq(tlv(0x31, seq(oid("550403"), tlv(0x0c, Buffer.from(cn)))));
const time = (d: Date) => tlv(0x17, Buffer.from(`${d.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));

/** A certificate for `host` (its subjectAltName), valid from yesterday for `days`, with its key, both PEM. */
function testCert(host: string, days = 30): { cert: string; key: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const now = Date.now();
  const san = seq(seq(oid("551d11"), tlv(0x04, seq(tlv(0x82, Buffer.from(host))))));
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    ECDSA_SHA256,
    name(host),
    seq(time(new Date(now - 86_400_000)), time(new Date(now + days * 86_400_000))),
    name(host),
    publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, san),
  );
  const der = seq(tbs, ECDSA_SHA256, tlv(0x03, Buffer.concat([Buffer.from([0]), sign("sha256", tbs, privateKey)])));
  const b64 = der.toString("base64").match(/.{1,64}/g)!.join("\n");
  return { cert: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ type: "pkcs8", format: "pem" }) as string };
}

const status = (o: Record<string, unknown>) => JSON.stringify({ BackendState: "Running", Self: { DNSName: `${HOST}.` }, CurrentTailnet: { MagicDNSEnabled: true }, CertDomains: [HOST], ...o });

test("certDomain: the MagicDNS name, or why Tailscale won't give it a certificate", () => {
  assert.deepEqual(certDomain(status({})), { host: HOST });
  assert.match(certDomain(status({ CertDomains: null })).why!, /HTTPS certificates aren't enabled/);
  assert.match(certDomain(status({ BackendState: "NeedsLogin" })).why!, /isn't signed in/);
  assert.match(certDomain(status({ BackendState: "Stopped" })).why!, /isn't running.*Stopped/);
  assert.match(certDomain("not json").why!, /isn't running/);
  assert.match(certFailure("500 Internal Server Error: your Tailscale account does not support getting TLS certs"), /HTTPS certificates aren't enabled/);
  assert.match(certFailure("\nsomething else\n"), /didn't give a certificate: something else/);
});

test("splitPem and certFor: tailscale cert's stdout as a certificate for this name, with its own key", () => {
  const c = testCert(HOST);
  const pem = splitPem(`${c.cert}${c.key}`)!;
  assert.ok(pem);
  const got = certFor(HOST, pem.cert, pem.key)!;
  assert.equal(got.host, HOST);
  assert.ok(Date.parse(got.expires) > Date.now());
  assert.equal(certFor("someone-else.example-tailnet.ts.net", pem.cert, pem.key), undefined, "another name's");
  assert.equal(certFor(HOST, pem.cert, testCert(HOST).key), undefined, "another key");
  assert.equal(splitPem("no pem here"), undefined);
});

let dual: Dual;
let port: number;
const one = testCert(HOST);

before(async () => {
  dual = serveBoth((req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`${(req.socket as { encrypted?: boolean }).encrypted ? "https" : "http"} ${req.url}`);
  });
  await new Promise<void>((done) => dual.net.listen(0, "127.0.0.1", done));
  port = (dual.net.address() as AddressInfo).port;
});
after(() => dual.close());

const plain = (path: string) =>
  new Promise<string>((done, fail) => {
    httpRequest({ host: "127.0.0.1", port, path }, (res) => {
      let s = "";
      res.on("data", (d) => (s += d)).on("end", () => done(s));
    })
      .on("error", fail)
      .end();
  });
// A new connection each time (agent: false): one already open keeps the certificate it was given.
const secure = (path: string) =>
  new Promise<string>((done, fail) => {
    httpsRequest({ host: "127.0.0.1", port, path, servername: HOST, ca: one.cert, agent: false, headers: { host: `${HOST}:${port}` } }, (res) => {
      let s = "";
      res.on("data", (d) => (s += d)).on("end", () => done(s));
    })
      .on("error", fail)
      .end();
  });

test("serveBoth: plain HTTP as before; a TLS handshake is refused until there's a certificate, then served", async () => {
  assert.equal(await plain("/a"), "http /a");
  await assert.rejects(secure("/b"));
  dual.setCertificate(one);
  assert.equal(await secure("/b"), "https /b");
  assert.equal(await plain("/c"), "http /c", "HTTP still answers beside it");
  dual.setCertificate(undefined);
  await assert.rejects(secure("/d"));
});
