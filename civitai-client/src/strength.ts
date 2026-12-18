// The strength harvest over the network: fetch a LoRA version (by id or by its file's SHA256), its model record and
// a page of its gallery images, then read the recommended strength from them (harvest.ts). Browser-safe.

import type { CallOptions, CivitaiClient } from "./client.js";
import { CivitaiError } from "./errors.js";
import { harvestStrength, type StrengthHarvest, type StrengthOptions } from "./harvest.js";
import type { CivitaiImage, CivitaiModel, CivitaiModelVersion } from "./types.js";

export interface FetchStrengthOptions extends StrengthOptions, CallOptions {
  /** The version by id. */
  versionId?: number;
  /** Or by the SHA256 of the file on disk. */
  sha256?: string;
  /** Gallery images to read besides the version's own (GET /images?modelVersionId=). Default 50; 0 skips the call. */
  galleryLimit?: number;
  /** Also read the model's description (one more call). Default true. */
  readModel?: boolean;
}

export interface FetchedStrength extends StrengthHarvest {
  version: CivitaiModelVersion;
  model: CivitaiModel | null;
  /** The gallery images read (besides the version's own). */
  gallery: CivitaiImage[];
}

/**
 * The recommended strength for one LoRA version, with the records it came from. Null when Civitai doesn't know the
 * hash. A failed model or gallery call is not fatal: the harvest uses what it has.
 */
export async function fetchStrength(client: CivitaiClient, o: FetchStrengthOptions): Promise<FetchedStrength | null> {
  const call: CallOptions = { signal: o.signal, timeoutMs: o.timeoutMs };
  let version: CivitaiModelVersion | null;
  if (o.versionId != null) version = await client.version(o.versionId, call);
  else if (o.sha256) version = await client.versionByHash(o.sha256, call);
  else throw new CivitaiError("http", "fetchStrength needs a versionId or a sha256.");
  if (!version) return null;
  const soft = async <T>(p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p;
    } catch (err) {
      if (o.signal?.aborted) throw err;
      return fallback;
    }
  };
  const [model, gallery] = await Promise.all([
    o.readModel === false || version.modelId == null ? null : soft(client.findModel(version.modelId, call), null),
    (o.galleryLimit ?? 50) > 0 ? soft(client.images({ modelVersionId: version.id, limit: Math.min(200, o.galleryLimit ?? 50) }, call).then((p) => p.items), [] as CivitaiImage[]) : ([] as CivitaiImage[]),
  ]);
  const harvest = harvestStrength({ version, model, images: gallery }, o);
  return { ...harvest, version, model, gallery };
}
