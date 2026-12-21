import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FetchLike } from "@btkulka/http-kit";
import { createReccoBeatsClient, ReccoBeatsError, spotifyIdFromHref } from "./index.js";

const id = (n: number) => `${"x".repeat(22 - String(n).length)}${n}`;

function stub(answer: (url: URL) => { status: number; body: unknown; headers?: Record<string, string> }) {
  const calls: URL[] = [];
  const fetch: FetchLike = async (url) => {
    const u = new URL(url);
    calls.push(u);
    const { status, body, headers } = answer(u);
    const h = new Map(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return { ok: status >= 200 && status < 300, status, headers: { get: (n: string) => h.get(n.toLowerCase()) ?? null }, text: async () => JSON.stringify(body) };
  };
  return { fetch, calls };
}

const featuresFor = (u: URL) =>
  (u.searchParams.get("ids") ?? "")
    .split(",")
    .filter((s) => !s.endsWith("9")) // ReccoBeats doesn't know ids ending in 9
    .map((sid) => ({ id: `uuid-${sid}`, href: `https://open.spotify.com/track/${sid}`, isrc: "GB1", tempo: 124.02, key: 9, mode: 0, energy: 0.81, danceability: 0.7, valence: 0.3, acousticness: 0.01, instrumentalness: 0.6, liveness: 0.1, loudness: -6.2, speechiness: 0.05 }));

test("audioFeatures asks 40 at a time and keys the answers by Spotify ID", async () => {
  const s = stub((u) => ({ status: 200, body: { content: featuresFor(u) } }));
  const c = createReccoBeatsClient({ fetch: s.fetch, batchDelayMs: 0 });
  const ids = Array.from({ length: 85 }, (_, i) => id(i));
  const progress: number[] = [];
  const got = await c.audioFeatures([...ids, ids[0]!, "not-an-id"], { onProgress: (d) => progress.push(d) });
  assert.deepEqual(s.calls.map((u) => u.searchParams.get("ids")!.split(",").length), [40, 40, 5]);
  assert.equal(s.calls[0]!.pathname, "/v1/audio-features");
  assert.deepEqual(progress, [40, 80, 85]);
  assert.equal(got.size, 85 - ids.filter((x) => x.endsWith("9")).length);
  const f = got.get(id(0))!;
  assert.equal(f.tempo, 124.02);
  assert.equal(f.key, 9);
  assert.equal(f.mode, 0);
  assert.equal(f.energy, 0.81);
  assert.equal(f.reccobeatsId, `uuid-${id(0)}`);
  assert.equal(got.has(id(9)), false);
});

test("unknown keys and zero tempos come back as null", async () => {
  const s = stub(() => ({ status: 200, body: { content: [{ id: "u", href: `https://open.spotify.com/track/${id(1)}`, key: -1, mode: 1, tempo: 0, energy: null }] } }));
  const f = (await createReccoBeatsClient({ fetch: s.fetch }).audioFeatures([id(1)])).get(id(1))!;
  assert.equal(f.key, null);
  assert.equal(f.tempo, null);
  assert.equal(f.energy, null);
  assert.equal(f.mode, 1);
});

test("tracks reads popularity, ISRC, artists and countries", async () => {
  const s = stub(() => ({
    status: 200,
    body: {
      content: [
        {
          id: "636463ea",
          trackTitle: "Mr. Brightside",
          artists: [{ id: "e40d", name: "The Killers", href: "https://open.spotify.com/artist/0C0XlULifJtAgn6ZNCW2eu" }],
          durationMs: 222200,
          isrc: "GBFFP0300052",
          href: `https://open.spotify.com/track/${id(2)}`,
          availableCountries: "AR,AU, AT",
          popularity: 61,
        },
        { id: "other", href: `https://open.spotify.com/track/${id(3)}`, popularity: 10 },
      ],
    },
  }));
  const got = await createReccoBeatsClient({ fetch: s.fetch }).tracks([id(2)]);
  assert.equal(s.calls[0]!.pathname, "/v1/track");
  assert.equal(got.size, 1, "an answer for a track not asked about is dropped");
  const t = got.get(id(2))!;
  assert.equal(t.popularity, 61);
  assert.equal(t.isrc, "GBFFP0300052");
  assert.deepEqual(t.artists, [{ reccobeatsId: "e40d", name: "The Killers", spotifyId: "0C0XlULifJtAgn6ZNCW2eu" }]);
  assert.deepEqual(t.availableCountries, ["AR", "AU", "AT"]);
});

test("nothing to ask means no request", async () => {
  const s = stub(() => ({ status: 200, body: { content: [] } }));
  assert.equal((await createReccoBeatsClient({ fetch: s.fetch }).audioFeatures([])).size, 0);
  assert.equal(s.calls.length, 0);
});

test("a 4xx throws ReccoBeats' own message and isn't retried; a 5xx is", async () => {
  const bad = stub(() => ({ status: 400, body: { status: 4004, errors: [{ path: "getAudioFeatures.ids", message: "size must be between 1 and 40" }] } }));
  await assert.rejects(
    createReccoBeatsClient({ fetch: bad.fetch }).audioFeatures([id(1)]),
    (e) => e instanceof ReccoBeatsError && e.status === 400 && /size must be between 1 and 40/.test(e.message),
  );
  assert.equal(bad.calls.length, 1);
  let n = 0;
  const flaky = stub((u) => (++n < 3 ? { status: 503, body: { error: "busy" } } : { status: 200, body: { content: featuresFor(u) } }));
  const got = await createReccoBeatsClient({ fetch: flaky.fetch, baseDelayMs: 1 }).audioFeatures([id(1)]);
  assert.equal(got.size, 1);
  assert.equal(flaky.calls.length, 3);
});

test("spotifyIdFromHref reads track and artist links and URIs", () => {
  assert.equal(spotifyIdFromHref("https://open.spotify.com/track/3n3Ppam7vgaVa1iaRUc9Lp"), "3n3Ppam7vgaVa1iaRUc9Lp");
  assert.equal(spotifyIdFromHref("https://open.spotify.com/intl-de/track/3n3Ppam7vgaVa1iaRUc9Lp?si=1"), "3n3Ppam7vgaVa1iaRUc9Lp");
  assert.equal(spotifyIdFromHref("spotify:track:3n3Ppam7vgaVa1iaRUc9Lp"), "3n3Ppam7vgaVa1iaRUc9Lp");
  assert.equal(spotifyIdFromHref("https://example.com"), null);
  assert.equal(spotifyIdFromHref(null), null);
});

test("the built entry is browser-safe: no node: imports, Buffer, process or require", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".js") && !x.includes(".test."))) {
    const src = readFileSync(join(dir, f), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(src, /from\s+["']node:|require\(|\bBuffer\b|\bprocess\./, f);
  }
});
