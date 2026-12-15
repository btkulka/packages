// @btkulka/meshy-client: the Meshy 3D API for Ben's apps. An API key in; image to 3D (create from a data URI,
// get, wait with backoff and an AbortSignal, list, delete, download the files), the balance, and a credit table
// per model and texture. Built on @btkulka/http-kit. Browser-safe: no node:* imports, no Buffer. The key loader
// (Benhäus credential `meshy`) is `@btkulka/meshy-client/key`, and the CLI (`meshy-3d`, src/cli) is Node-only;
// neither is exported here.
// Source imports use .js extensions; no import.meta or top-level await (the CommonJS build needs neither).

export { createMeshyClient, MESHY_API_URL, retryable, USER_AGENT, type Balance, type MeshyClient, type MeshyClientOptions, type MeshyFetch, type MeshyFetchResponse } from "./client.js";
export type { CallOptions } from "./call.js";
export { categoryOf, invalid, isMeshyError, MeshyError, RETRYABLE_TASK_ERRORS, type MeshyErrorCategory, type MeshyErrorCode, type TaskError } from "./errors.js";
export {
  GEOMETRY_RESOLUTIONS,
  imageTo3dBody,
  MAX_TEXTURE_PROMPT,
  MAX_VIEWS,
  MULTI_IMAGE_PATH,
  MODEL_FORMATS,
  MODEL_TYPES,
  POSE_MODES,
  taskFailure,
  TEXTURE_RESOLUTIONS,
  TOPOLOGIES,
  type GenerateResult,
  type ImageBytes,
  type ImageTo3dApi,
  type ImageTo3dBody,
  type ImageTo3dRequest,
  type ListOptions,
  type ModelFormat,
  type PoseMode,
  type Task,
  type TaskStatus,
  type Topology,
  type WaitOptions,
} from "./image-to-3d.js";
export {
  AI_MODELS,
  aiModel,
  API_SOURCE,
  DEFAULT_AI_MODEL,
  DEFAULT_SMART_TOPOLOGY_MODEL,
  estimateCredits,
  estimateRunCredits,
  formatUsd,
  PLANS,
  PLANS_SOURCE,
  PRICES_READ_ON,
  PRICES_SOURCE,
  usdOf,
  usdPerCreditOf,
  type AiModelInfo,
  type CreditCost,
  type CreditInput,
  type GeometryResolution,
  type ModelType,
  type PlanInfo,
  type RunCredits,
  type TextureResolution,
} from "./pricing.js";
export {
  ANIMATIONS_PATH,
  animateBody,
  animationResult,
  MAX_ACTIONS,
  MAX_RIG_DATA_URI_BYTES,
  MAX_RIG_TRIANGLES,
  rigBody,
  RIGGING_PATH,
  rigResult,
  SKELETON_TEMPLATES,
  type AnimateBody,
  type AnimateRequest,
  type AnimationResult,
  type AnimationType,
  type RigBody,
  type RigRequest,
  type RigResult,
  type SkeletonTemplate,
  type TaskApi,
} from "./rigging.js";
export { ANIMATION_CREDITS_PER_ACTION, animationCredits, LOW_POLY_SURCHARGE, REMESH_CREDITS, RIGGING_CREDITS, RIGGING_PRICES_READ_ON } from "./pricing.js";
export { liftOutput, MAX_PROMPT, TASKS_V2_PATH, TEXT_AI_MODELS, TEXT_TO_3D_PATH, TEXT_TO_3D_PRICES_READ_ON, TEXTURE_MODELS, textTo3dApi, textTo3dBody, textTo3dCredits, type TextAiModel, type TextTo3dApi, type TextTo3dBody, type TextTo3dRequest, type TextureModel } from "./text-to-3d.js";
export { bytesToBase64, dataUri, IMAGE_TYPES, imageTypeOf, MAX_IMAGE_BYTES, shortDataUri, type ImageMimeType } from "./bytes.js";
export type { FetchLike, FetchLikeInit, FetchLikeResponse } from "@btkulka/http-kit";
