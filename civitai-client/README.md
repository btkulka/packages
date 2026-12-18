# @btkulka/civitai-client

The [Civitai](https://civitai.com) REST API (v1) for Ben's apps, and what orson and starfall each wrote for themselves around it:

- **the API**: model search (a raw page, or hits in the shape orson's Civitai browser lists), a model, a version by id or by a file's SHA256 (`by-hash`, null when Civitai doesn't know the file), example images with their generation settings, articles, any other GET, and a token check;
- **a download checked by SHA256** (`/node`): the token goes to Civitai's own hosts only and is dropped on the redirect to the storage host; the file is written as `<name>.part`, resumed with a Range request, hashed as it arrives, and renamed only when the hash matches;
- **the LoRA strength harvest**: the strength the creator states in the version or model description, else the median weight the example images were made with; nothing invented;
- **the other metadata parsers** from starfall's harvester: sampling settings (image meta first, prose fallback), recommended negatives, a newer version on the same base and an Anima port;
- **the Benhäus credential adapter** (`civitai/orson`, env `CIVITAI_API_KEY`).

Built on [`@btkulka/http-kit`](../http-kit): a per-attempt timeout, a 429 that waits out Retry-After, a 5xx or dropped connection that backs off (4 attempts), never another 4xx or an abort. The index is browser-safe (no `node:*`); `./node` and `./key` are Node only. ESM and CommonJS builds.

```json
"dependencies": { "@btkulka/civitai-client": "file:../packages/civitai-client" }
```

## The key

Civitai answers search and lookups without a key; about half the model downloads redirect to a sign-in without one. Benhäus already holds the shared key as credential **`civitai/orson`** (field `apiKey`, env `CIVITAI_API_KEY`, injected into orson and starfall); the id stays `civitai/orson` because Orson looks it up by it. `package.json` › `benhaus.credential` describes it for Settings › Credentials: tested with `GET /api/v1/models?favorites=true&limit=1` and `Authorization: Bearer`, which needs a good key (401 without one).

```ts
import { loadCivitaiKey } from "@btkulka/civitai-client/key";   // Node: Benhäus, else CIVITAI_API_KEY / CIVIT_AI_API_KEY
import { createCivitaiClient } from "@btkulka/civitai-client";

const civitai = createCivitaiClient({ token: await loadCivitaiKey({ app: "orson" }) });
```

In a browser or when the app has the env already: `civitaiFromEnv(process.env).apiKey`. `client.testToken()` checks a pasted key's shape first (spaces, `Bearer `, `key=`, length) and then asks Civitai; it never throws.

## API

```ts
createCivitaiClient({ token?, fetch?, baseUrl?, userAgent?, timeoutMs?, retry? }): CivitaiClient

client.searchModels(params?)          // GET /models → { items: CivitaiModel[], metadata }
client.search({ query, type?, baseModel?, limit? = 20, ... })   // → SearchHit[] (each model's newest version)
client.model(id) / client.findModel(id)            // the second is null on a 404
client.version(id)                    // files with hashes and download URLs, trainedWords, model.name
client.versionByHash(sha256)          // null when Civitai doesn't know the file
client.images({ modelVersionId, limit, ... })      // example images with meta
client.articles(params?) / client.article(id)
client.get(path, query?)              // anything else
client.testToken()                    // { ok, message }
```

Errors are `CivitaiError` (an http-kit `HttpError`) with a `code`: `auth`, `not-found`, `rate-limited`, `http`, `timeout`, `network`, `aborted`, and for downloads `needs-auth`, `key-refused`, `not-downloadable`, `no-file`, `hash-mismatch`, `exists-different`.

Helpers: `pickPrimaryFile(files, match?)`, `fileSha256`, `fileBytes`, `pickThumbUrl`, `pickTrigger` (the first trained word), `toSearchHit`, `slugify`, `slugFileName(model, version, original)` (`<model>__<version>.<ext>`, orson's naming), `safeFileName`, `tokenProblem`, `modelUrl(modelId, versionId?, site?)` (`CIVITAI_RED_SITE` for mature models since Apr 2026).

### Download (Node)

```ts
import { downloadVersion, sha256File } from "@btkulka/civitai-client/node";

const r = await downloadVersion({
  client: civitai,
  versionId: 1234567,              // or version: a record already fetched
  destDir: "D:/AI/models/loras",   // the app's folder
  fileName: "original",            // or "slug" (orson), or ({ version, file, modelName }) => name
  file: undefined,                 // a substring to pick a non-primary file
  onExisting: "error",             // a different file with the name: "error" or "replace"
  onProgress: (e) => {},           // { versionId, fileName, receivedBytes, totalBytes, phase, message? }
  signal,
});
// r: { path, fileName, bytes, sha256, verified, reused, resumed, storageHost, modelName, versionName, baseModel,
//      trainedWords, trigger, thumbnailUrl, modelId, versionId, file }
```

A file already there with the right hash comes back `reused: true` without a request. A version that is `usageControl` other than "Download" (site-only) is refused before anything is fetched. `dryRun: true` follows the redirects to the storage host and stops. A download that receives nothing for `stallTimeoutMs` (60 s) fails with `timeout`. `tokenHosts` (default civitai.com, civitai.red and their www) says where the token may go.

### Strength harvest

```ts
import { fetchStrength, harvestStrength } from "@btkulka/civitai-client";

const s = await fetchStrength(civitai, { sha256 });   // or { versionId }; null when Civitai doesn't know the file
// s.weight: the strength to record or null; s.source: "description" | "images" | null;
// s.fromDescription, s.fromImages, s.imageWeights, s.imageRange; plus the version, model and gallery records.
```

`fetchStrength` reads the version (its own images carry meta), the model record (its description is the prompting guide) and a page of the version's gallery (`galleryLimit`, default 50; 0 skips it). A failed model or gallery call isn't fatal. `harvestStrength({ version, model?, images? }, { minImages = 3, prefer = "description" })` does the same over records you have. Image weights are matched by version id (`meta.civitaiResources`), by hash or name (`meta.resources`, LoRA types only), or by `<lora:name:weight>` in the prompt (`loraTargetOf(version)` builds the match; pass your own `target` for a renamed file). `parseRecommendedWeight(text)` is starfall's prose parser: a range gives its middle, a 0-10 figure above 2 is read as tenths.

### Metadata parsers

`htmlToText`, `deriveSettings(version, prose)` → `{ cfg, steps, sampler, scheduler, clipSkip, width, height }` (ComfyUI sampler and scheduler names, `mapSampler`), `settingsProse(version, model)` (the version's own text, the model's only for a single-version model), `parseNegatives(prose)`, `versionStatus(version, model, portBase = "Anima")` → `{ versionId, publishedAt, newerVersion, animaVersion }`, `modal`, `median`. These are starfall's `tools/harvest-parse.mjs` with its audit regressions kept as tests.

## Not here

orson's asset catalog (`src/civitai/assets-db.ts`: better-sqlite3 + zod, protected rows, reconcile against disk) and its in-app Connect window (Electron) stay in orson. starfall's harvest loop (walking its model folders, the hash and model caches, `docs/civitai-refs/*.md`, `server/civitai-assets.json`, the lora-config sync) stays in starfall: it calls this package for each file.

## Tests

`npm test`: the API on a fake fetch (filters, Bearer only to the API host, by-hash 404, retries), the token check, the credential, the strength harvest, the download on a fake Civitai and storage host in a temp folder (token dropped on the redirect, resume, gated files, hash mismatch, site-only versions, an existing file, a dry run), and starfall's parser regressions. Nothing talks to Civitai.
