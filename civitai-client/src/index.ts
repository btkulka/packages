// @btkulka/civitai-client: the Civitai REST API for Ben's apps. Search, a model, a version (by id or by a file's
// SHA256), example images, articles and a token check, built on @btkulka/http-kit; the LoRA strength harvest and the
// other metadata parsers (settings, negatives, version status). Browser-safe: no node:* imports. The download
// (`./node`) and the Benhäus key loader (`./key`) are Node-only entries.
// Source imports use .js extensions; no import.meta or top-level await (the CommonJS build needs neither).

export {
  CIVITAI_API_URL,
  CIVITAI_RED_SITE,
  CIVITAI_SITE,
  createCivitaiClient,
  hostOf,
  modelUrl,
  queryString,
  USER_AGENT,
  type CallOptions,
  type CivitaiClient,
  type CivitaiClientOptions,
  type SearchOptions,
  type TokenStatus,
} from "./client.js";
export { CivitaiError, codeForStatus, isCivitaiError, toCivitaiError, type CivitaiErrorCode } from "./errors.js";
export {
  extensionOf,
  fileBytes,
  fileSha256,
  pickPrimaryFile,
  pickThumbUrl,
  pickTrigger,
  safeFileName,
  slugFileName,
  slugify,
  toSearchHit,
  tokenProblem,
  versionModelName,
  type SearchHit,
} from "./pick.js";
export {
  deriveSettings,
  harvestStrength,
  htmlToText,
  loraTargetOf,
  loraWeightsInImages,
  loraWeightsInMeta,
  mapSampler,
  median,
  modal,
  parseNegatives,
  parseRecommendedWeight,
  settingsProse,
  versionStatus,
  type LoraTarget,
  type RecommendedSettings,
  type SamplerPick,
  type StrengthHarvest,
  type StrengthOptions,
  type VersionBrief,
  type VersionStatus,
} from "./harvest.js";
export { fetchStrength, type FetchedStrength, type FetchStrengthOptions } from "./strength.js";
export { CIVITAI_CREDENTIAL, CIVITAI_ENV, CIVITAI_ENV_ALIASES, civitaiFromEnv, hasCivitaiAuth, type CivitaiCredential } from "./credential.js";
export type * from "./types.js";
export { HttpError, type FetchLike, type FetchLikeInit, type FetchLikeResponse } from "@btkulka/http-kit";
