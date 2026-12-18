// Small pure helpers over Civitai records: which file is the model, the first thumbnail, a search hit in the shape
// orson's UI shows, file names, the trigger word, and a check of a pasted token's shape.

import type { CivitaiFile, CivitaiImage, CivitaiModel, CivitaiModelVersion } from "./types.js";

/**
 * The version's model file: the one Civitai marks `primary`, else the first weights file (.safetensors, .pt, .ckpt,
 * .bin), else the first file. With `match`, the first file whose name contains it (case-insensitive), or null.
 */
export function pickPrimaryFile(files: CivitaiFile[] | undefined, match?: string): CivitaiFile | null {
  if (!files || files.length === 0) return null;
  if (match) return files.find((f) => (f.name ?? "").toLowerCase().includes(match.toLowerCase())) ?? null;
  return (
    files.find((f) => f.primary === true) ??
    files.find((f) => f.type === "Model") ??
    files.find((f) => /\.(safetensors|pt|ckpt|bin)$/i.test(f.name ?? "")) ??
    files[0] ??
    null
  );
}

/** The file's SHA256 in lower case, or null when Civitai doesn't list one. */
export function fileSha256(file: CivitaiFile | null | undefined): string | null {
  const h = file?.hashes?.SHA256 ?? file?.hashes?.sha256;
  return h ? h.toLowerCase() : null;
}

/** The file's size in bytes from `sizeKB`, or null. */
export function fileBytes(file: CivitaiFile | null | undefined): number | null {
  return typeof file?.sizeKB === "number" ? Math.round(file.sizeKB * 1024) : null;
}

/** The first image with a URL, or null. */
export function pickThumbUrl(images: CivitaiImage[] | undefined): string | null {
  for (const img of images ?? []) if (typeof img.url === "string" && img.url.length > 0) return img.url;
  return null;
}

/** The first trained word, trimmed: the trigger phrase most LoRAs are prompted with. "" when there is none. */
export function pickTrigger(trainedWords: string[] | undefined): string {
  return trainedWords?.[0]?.trim() ?? "";
}

/** One search result, the newest version of a model: what orson's Civitai browser lists. */
export interface SearchHit {
  modelId: number;
  versionId: number;
  name: string;
  versionName: string;
  creator: string | null;
  baseModel: string | null;
  trainedWords: string[];
  thumbnailUrl: string | null;
  nsfw: boolean;
  /** Size of the primary file in KB, when reported. */
  fileSizeKb: number | null;
  /** SHA256 of the primary file (lower-case hex), when reported. */
  sha256: string | null;
  fileName: string | null;
  /** The model type ("LORA", "Checkpoint"…), when reported. */
  type: string | null;
}

/** A model from GET /models as a SearchHit (its first version: the newest). Null when it has no versions. */
export function toSearchHit(model: CivitaiModel): SearchHit | null {
  const version = model.modelVersions?.[0];
  if (!version) return null;
  const file = pickPrimaryFile(version.files);
  return {
    modelId: model.id,
    versionId: version.id,
    name: model.name ?? "(untitled)",
    versionName: version.name ?? "v?",
    creator: model.creator?.username ?? null,
    baseModel: version.baseModel ?? null,
    trainedWords: Array.isArray(version.trainedWords) ? version.trainedWords : [],
    thumbnailUrl: pickThumbUrl(version.images),
    nsfw: model.nsfw === true,
    fileSizeKb: typeof file?.sizeKB === "number" ? file.sizeKB : null,
    sha256: fileSha256(file),
    fileName: file?.name ?? null,
    type: model.type ?? null,
  };
}

/** Lower-case letters and digits with single hyphens; "untitled" when nothing is left. */
export function slugify(s: string, max = 80): string {
  const out = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");
  return out || "untitled";
}

/** The extension of a file name, lower case, without the dot; `fallback` when there is none. */
export function extensionOf(name: string | undefined, fallback = "safetensors"): string {
  const m = (name ?? "").match(/\.([a-zA-Z0-9]+)$/);
  return m ? m[1]!.toLowerCase() : fallback;
}

/**
 * `<model>__<version>.<ext>`, each part slugged: predictable and sortable, instead of Civitai's "12345.safetensors"
 * (orson's naming for installs).
 */
export function slugFileName(modelName: string, versionName: string, originalName?: string): string {
  return `${slugify(modelName)}__${slugify(versionName)}.${extensionOf(originalName)}`;
}

/** A file name safe on Windows: no path, none of <>:"/\|?* or control characters. */
export function safeFileName(raw: string, fallback = "civitai-model.safetensors"): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[<>:"|?*\x00-\x1f]/g, "_").trim().replace(/[. ]+$/, "");
  return clean || fallback;
}

/**
 * Why a pasted token won't work, before it is sent: whitespace around it, a "Bearer " or "key=" prefix, characters
 * other than letters and digits, or too short. Null when it looks like a Civitai key (32 letters and digits).
 */
export function tokenProblem(raw: string): string | null {
  const t = raw.trim();
  if (t !== raw) return "The token has spaces around it; paste it again without them.";
  if (/^bearer\s+/i.test(t)) return "The token starts with 'Bearer '; paste only the key.";
  if (/^(key|token)=/i.test(t)) return "The token starts with 'key=' or 'token='; paste only the key.";
  if (!/^[A-Za-z0-9]+$/.test(t)) return "The token has characters other than letters and digits; Civitai keys have only those.";
  if (t.length < 24) return `The token looks too short (${t.length} characters; Civitai keys are 32).`;
  return null;
}

/** The version's parent model name when the record carries it (/model-versions/:id and by-hash do). */
export function versionModelName(version: CivitaiModelVersion): string | null {
  const n = version.model?.name?.trim();
  return n ? n : null;
}
