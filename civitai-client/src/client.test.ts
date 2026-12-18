import assert from "node:assert/strict";
import { test } from "node:test";
import { createCivitaiClient, fetchStrength, harvestStrength, isCivitaiError, loraWeightsInMeta, parseRecommendedWeight, tokenProblem, type FetchLikeInit } from "./index.js";
import { civitaiFromEnv, hasCivitaiAuth } from "./credential.js";

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

/** Replies by a router over the request; every call recorded. */
function fakeFetch(route: (url: string, n: number) => Reply) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetch = async (url: string, init: FetchLikeInit = {}) => {
    calls.push({ url, headers: init.headers ?? {} });
    const r = route(url, calls.length - 1);
    const text = r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    const h = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: (k: string) => h.get(k.toLowerCase()) ?? null }, text: async () => text };
  };
  return { fetch, calls };
}

const TOKEN = "0123456789abcdef0123456789abcdef";
const fast = { attempts: 3, baseDelayMs: 0, maxDelayMs: 0 };

test("search: GET /models with repeated filters, the token as Bearer, hits in orson's shape", async () => {
  const f = fakeFetch(() => ({
    status: 200,
    body: {
      items: [
        {
          id: 7,
          name: "Ink Style",
          type: "LORA",
          nsfw: false,
          creator: { username: "ann" },
          modelVersions: [{ id: 70, name: "v2", baseModel: "Illustrious", trainedWords: ["inkstyle"], images: [{ url: "https://img/1.jpg" }], files: [{ name: "ink.safetensors", sizeKB: 1024, primary: true, hashes: { SHA256: "ABC" } }] }],
        },
        { id: 8, name: "No versions", modelVersions: [] },
      ],
    },
  }));
  const c = createCivitaiClient({ token: TOKEN, fetch: f.fetch, retry: fast });
  const hits = await c.search({ query: "ink", type: "LORA", baseModels: ["Illustrious", "SDXL 1.0"], limit: 5 });
  assert.equal(hits.length, 1);
  assert.deepEqual(hits[0], {
    modelId: 7,
    versionId: 70,
    name: "Ink Style",
    versionName: "v2",
    creator: "ann",
    baseModel: "Illustrious",
    trainedWords: ["inkstyle"],
    thumbnailUrl: "https://img/1.jpg",
    nsfw: false,
    fileSizeKb: 1024,
    sha256: "abc",
    fileName: "ink.safetensors",
    type: "LORA",
  });
  const u = new URL(f.calls[0]!.url);
  assert.equal(u.pathname, "/api/v1/models");
  assert.deepEqual(u.searchParams.getAll("baseModels"), ["Illustrious", "SDXL 1.0"]);
  assert.equal(u.searchParams.get("types"), "LORA");
  assert.equal(u.searchParams.get("limit"), "5");
  assert.equal(f.calls[0]!.headers.Authorization, `Bearer ${TOKEN}`);
});

test("no token: no Authorization header", async () => {
  const f = fakeFetch(() => ({ status: 200, body: { id: 1 } }));
  await createCivitaiClient({ fetch: f.fetch }).model(1);
  assert.equal(f.calls[0]!.headers.Authorization, undefined);
});

test("versionByHash: null on 404, lower-cases the hash; a 404 elsewhere throws not-found", async () => {
  const f = fakeFetch(() => ({ status: 404, body: { error: "Model not found" } }));
  const c = createCivitaiClient({ fetch: f.fetch, retry: fast });
  assert.equal(await c.versionByHash("ABCDEF"), null);
  assert.match(f.calls[0]!.url, /by-hash\/abcdef$/);
  await assert.rejects(c.version(5), (e) => isCivitaiError(e, "not-found") && /Model not found/.test(e.message));
});

test("a 429 is retried after Retry-After, a 5xx backs off, a 401 is not retried", async () => {
  const f = fakeFetch((_, n) => (n === 0 ? { status: 429, headers: { "Retry-After": "0" } } : n === 1 ? { status: 503 } : { status: 200, body: { id: 3 } }));
  const c = createCivitaiClient({ fetch: f.fetch, retry: fast });
  assert.equal((await c.model(3)).id, 3);
  assert.equal(f.calls.length, 3);
  const g = fakeFetch(() => ({ status: 401, body: { error: "Unauthorized" } }));
  await assert.rejects(createCivitaiClient({ fetch: g.fetch, retry: fast }).model(3), (e) => isCivitaiError(e, "auth") && e.status === 401);
  assert.equal(g.calls.length, 1);
});

test("testToken: a bad paste is caught without a request; 200 accepts, 401 refuses", async () => {
  const f = fakeFetch(() => ({ status: 200, body: { items: [] } }));
  assert.equal((await createCivitaiClient({ token: `Bearer ${TOKEN}`, fetch: f.fetch }).testToken()).ok, false);
  assert.equal((await createCivitaiClient({ token: null, fetch: f.fetch }).testToken()).ok, false);
  assert.equal(f.calls.length, 0);
  assert.equal((await createCivitaiClient({ token: TOKEN, fetch: f.fetch }).testToken()).ok, true);
  assert.match(f.calls[0]!.url, /favorites=true/);
  const g = fakeFetch(() => ({ status: 401, body: { error: "nope" } }));
  const s = await createCivitaiClient({ token: TOKEN, fetch: g.fetch }).testToken();
  assert.equal(s.ok, false);
  assert.match(s.message, /refused/);
});

test("tokenProblem names the usual paste mistakes", () => {
  assert.equal(tokenProblem(TOKEN), null);
  assert.match(tokenProblem(` ${TOKEN}`)!, /spaces/);
  assert.match(tokenProblem(`key=${TOKEN}`)!, /key=/);
  assert.match(tokenProblem("abc")!, /short/);
});

test("credential: CIVITAI_API_KEY, else orson's CIVIT_AI_API_KEY; blanks ignored", () => {
  assert.deepEqual(civitaiFromEnv({ CIVITAI_API_KEY: " k1 " }), { apiKey: "k1" });
  assert.deepEqual(civitaiFromEnv({ CIVITAI_API_KEY: " ", CIVIT_AI_API_KEY: "k2" }), { apiKey: "k2" });
  assert.deepEqual(civitaiFromEnv({}), {});
  assert.equal(hasCivitaiAuth({ apiKey: "  " }), false);
});

// ─── Strength ──────────────────────────────────────────────────────────────

test("parseRecommendedWeight: decimals, ranges, 0-10 figures, nothing stated", () => {
  assert.equal(parseRecommendedWeight("Recommended strength: 0.8"), 0.8);
  assert.equal(parseRecommendedWeight("weight 0.6-0.9 works best"), 0.75);
  assert.equal(parseRecommendedWeight("use it at a strength around 7"), 0.7);
  assert.equal(parseRecommendedWeight("weight: 1"), 1);
  assert.equal(parseRecommendedWeight("a lovely style"), null);
});

test("loraWeightsInMeta: by version id, by hash, by name, and <lora:…> in the prompt", () => {
  const target = { versionId: 70, hashes: ["ABCDEF0123456789"], names: ["ink"] };
  assert.deepEqual(loraWeightsInMeta({ civitaiResources: [{ type: "lora", weight: 0.7, modelVersionId: 70 }, { type: "lora", weight: 0.3, modelVersionId: 99 }] }, target), [0.7]);
  assert.deepEqual(loraWeightsInMeta({ resources: [{ type: "lora", name: "other", weight: 0.9, hash: "abcdef0123" }] }, target), [0.9]);
  assert.deepEqual(loraWeightsInMeta({ resources: [{ type: "lora", name: "INK", weight: 0.65 }] }, target), [0.65]);
  assert.deepEqual(loraWeightsInMeta({ prompt: "1girl, <lora:ink:0.55>, <lora:other:1>" }, target), [0.55]);
  assert.deepEqual(loraWeightsInMeta({ resources: [{ type: "model", name: "ink", weight: 1 }] }, target), []);
  assert.deepEqual(loraWeightsInMeta(null, target), []);
});

test("harvestStrength: the stated value wins; images count only with enough of them; nothing invented", () => {
  const img = (w: number, i: number) => ({ id: i, meta: { civitaiResources: [{ type: "lora", weight: w, modelVersionId: 70 }] } });
  const version = { id: 70, files: [{ name: "ink.safetensors", hashes: { SHA256: "ABCDEF" } }], images: [img(0.6, 1), img(0.8, 2)] };
  const stated = harvestStrength({ version: { ...version, description: "<p>Strength 0.9</p>" } });
  assert.equal(stated.weight, 0.9);
  assert.equal(stated.source, "description");
  const twoImages = harvestStrength({ version });
  assert.equal(twoImages.weight, null);
  assert.deepEqual(twoImages.imageRange, [0.6, 0.8]);
  const more = harvestStrength({ version, images: [img(0.7, 3), img(0.7, 1)] });
  assert.equal(more.fromImages, 0.7);
  assert.equal(more.source, "images");
  const model = { id: 7, description: "weight 0.5", modelVersions: [{ id: 70 }] };
  assert.equal(harvestStrength({ version, model }).weight, 0.5);
  assert.equal(harvestStrength({ version, model, images: [img(0.7, 3)] }, { prefer: "images" }).weight, 0.7);
});

test("fetchStrength: by hash, then the model and the gallery; null when Civitai doesn't know the file", async () => {
  const f = fakeFetch((url) => {
    if (url.includes("/by-hash/")) return url.endsWith("/unknown") ? { status: 404 } : { status: 200, body: { id: 70, modelId: 7, files: [{ name: "ink.safetensors" }] } };
    if (url.includes("/models/7")) return { status: 200, body: { id: 7, description: "<b>Recommended weight:</b> 0.75", modelVersions: [{ id: 70 }] } };
    if (url.includes("/images")) return { status: 200, body: { items: [{ id: 1, meta: { prompt: "<lora:ink:0.6>" } }] } };
    return { status: 500 };
  });
  const c = createCivitaiClient({ fetch: f.fetch, retry: fast });
  const s = await fetchStrength(c, { sha256: "ABC" });
  assert.equal(s?.weight, 0.75);
  assert.deepEqual(s?.imageWeights, [0.6]);
  assert.match(f.calls.find((x) => x.url.includes("/images"))!.url, /modelVersionId=70/);
  assert.equal(await fetchStrength(c, { sha256: "unknown" }), null);
});
