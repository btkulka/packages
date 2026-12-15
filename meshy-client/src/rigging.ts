// Rigging and Animation (docs.meshy.ai/api/rigging and /api/animation, read 2026-12-14). Rigging puts a skeleton in
// a textured humanoid (or four-legged) model and answers it rigged, with a walk and a run; Animation puts library
// actions on a rig. Both are tasks like image to 3D (the same get / wait / list / delete), with their own bodies.

import type { CallOptions, Transport } from "./call.js";
import { invalid, MeshyError } from "./errors.js";
import { imageTo3dApi, type Task, type WaitOptions } from "./image-to-3d.js";

export const RIGGING_PATH = "/openapi/v1/rigging";
export const ANIMATIONS_PATH = "/openapi/v1/animations";

export type AnimationType = "biped" | "quadruped";
export type SkeletonTemplate =
  | "meshyrig"
  | "mixamo"
  | "ue5_mannequin"
  | "max_biped"
  | "unity_humanoid"
  | "maya_human_ik"
  | "blender_rigify_basic_human"
  | "cc5_hd_neutral_base"
  | "daz_genesis9";
export const SKELETON_TEMPLATES: readonly SkeletonTemplate[] = [
  "meshyrig",
  "mixamo",
  "ue5_mannequin",
  "max_biped",
  "unity_humanoid",
  "maya_human_ik",
  "blender_rigify_basic_human",
  "cc5_hd_neutral_base",
  "daz_genesis9",
];
/** A model to rig can have at most this many triangles (a quad counts as 2). */
export const MAX_RIG_TRIANGLES = 380_000;
/** A model_url data URI can be at most this big. */
export const MAX_RIG_DATA_URI_BYTES = 100 * 1024 * 1024;
/** Library actions per Animation request. */
export const MAX_ACTIONS = 10;

export interface RigRequest {
  /** A finished task to rig (image / multi-image / text to 3D, its low-poly id, a Convert or Resize task). */
  inputTaskId?: string;
  /** Or a GLB as a public https URL or a data URI (face toward +Z). */
  modelUrl?: string;
  /** Default biped. */
  animationType?: AnimationType;
  /** Meters; Meshy scales the rig to it. Biped default 1.7. */
  heightMeters?: number;
  /** Biped only. Default meshyrig (24 bones, centimetres); others are in metres. */
  skeletonTemplate?: SkeletonTemplate;
  /** Biped only. */
  includeFingers?: boolean;
}

export interface RigBody {
  input_task_id?: string;
  model_url?: string;
  animation_type?: AnimationType;
  height_meters?: number;
  skeleton_template?: SkeletonTemplate;
  include_fingers?: boolean;
}

export interface AnimateRequest {
  /** A SUCCEEDED Rigging task. */
  rigTaskId: string;
  /** Library action ids (1–10, no repeats): one file, one clip per action, in this order. */
  actionIds?: number[];
  /** Or a Text / Video to Motion task's clip. */
  motionTaskId?: string;
  /** Frames a second for the output (24, 25, 30 or 60): a post-process. */
  fps?: 24 | 25 | 30 | 60;
}

export interface AnimateBody {
  rig_task_id: string;
  action_id?: number;
  action_ids?: number[];
  motion_task_id?: string;
  post_process?: { operation_type: "change_fps"; fps: number };
}

/** The rigging task's result: the rigged character and its walk and run. */
export interface RigResult {
  rigged_character_glb_url?: string;
  rigged_character_fbx_url?: string;
  basic_animations?: Record<string, string | undefined>;
}

export interface AnimationResult {
  animation_glb_url?: string;
  animation_fbx_url?: string;
  [field: string]: string | undefined;
}

export function rigBody(req: RigRequest): RigBody {
  const task = req.inputTaskId?.trim();
  const url = req.modelUrl?.trim();
  if (!task && !url) throw invalid("Rigging needs a task id (inputTaskId) or a GLB (modelUrl).");
  if (url && !task && !/^(https:\/\/|data:)/i.test(url)) throw invalid("modelUrl must be an https URL or a data URI.");
  const type = req.animationType ?? "biped";
  if (type !== "biped" && type !== "quadruped") throw invalid(`Unknown animation type ${String(type)}: biped or quadruped.`);
  if (req.heightMeters !== undefined && !(req.heightMeters >= 0)) throw invalid("heightMeters can't be negative.");
  if (req.skeletonTemplate !== undefined) {
    if (!SKELETON_TEMPLATES.includes(req.skeletonTemplate)) throw invalid(`Unknown skeleton ${String(req.skeletonTemplate)}: ${SKELETON_TEMPLATES.join(", ")}.`);
    if (type === "quadruped") throw invalid("A skeleton template is for a biped rig only.");
  }
  if (req.includeFingers && type === "quadruped") throw invalid("Finger bones are for a biped rig only.");
  const body: RigBody = task ? { input_task_id: task } : { model_url: url };
  if (req.animationType) body.animation_type = type;
  if (req.heightMeters !== undefined) body.height_meters = req.heightMeters;
  if (req.skeletonTemplate) body.skeleton_template = req.skeletonTemplate;
  if (req.includeFingers) body.include_fingers = true;
  return body;
}

export function animateBody(req: AnimateRequest): AnimateBody {
  const rig = req.rigTaskId?.trim();
  if (!rig) throw invalid("Animation needs the rigging task's id (rigTaskId).");
  const ids = req.actionIds ?? [];
  if (!ids.length === !req.motionTaskId) throw invalid("Send library action ids or a motion task, one of the two.");
  if (ids.length > MAX_ACTIONS) throw invalid(`At most ${MAX_ACTIONS} actions a request.`);
  if (new Set(ids).size !== ids.length) throw invalid("An action is listed twice.");
  if (ids.some((n) => !Number.isInteger(n) || n < 0)) throw invalid("Action ids are whole numbers from 0.");
  const body: AnimateBody = { rig_task_id: rig };
  if (ids.length === 1) body.action_id = ids[0];
  else if (ids.length) body.action_ids = ids;
  else body.motion_task_id = req.motionTaskId!.trim();
  if (req.fps !== undefined) {
    if (![24, 25, 30, 60].includes(req.fps)) throw invalid("fps is 24, 25, 30 or 60.");
    body.post_process = { operation_type: "change_fps", fps: req.fps };
  }
  return body;
}

export interface TaskApi<Req, Body> {
  /** The body `create` would send, after the same checks. Sends nothing. */
  request(req: Req): Body;
  /** **Paid.** Creates the task and answers its id. Retried only on a 429. */
  create(req: Req, o?: CallOptions): Promise<string>;
  get(id: string, o?: CallOptions): Promise<Task>;
  wait(idOrTask: string | Task, o?: WaitOptions): Promise<Task>;
  list(o?: { pageNum?: number; pageSize?: number } & CallOptions): Promise<Task[]>;
  delete(id: string, o?: CallOptions): Promise<void>;
}

function taskApi<Req, Body>(t: Transport, download: (url: string, o?: CallOptions) => Promise<Uint8Array>, path: string, build: (req: Req) => Body): TaskApi<Req, Body> {
  // get / wait / list / delete are the same on every task endpoint.
  const base = imageTo3dApi(t, download, path);
  return {
    request: build,
    async create(req, o = {}) {
      const body = build(req);
      const r = await t.call<{ result?: unknown }>("POST", path, { body, signal: o.signal, retry: "refused", timeoutMs: 300_000 });
      const id = r.data?.result;
      if (typeof id !== "string" || !id) throw new MeshyError("Meshy answered the new task without an id.", { body: r.data });
      return id;
    },
    get: base.get,
    wait: base.wait,
    list: (o = {}) => base.list(o),
    delete: base.delete,
  };
}

export const riggingApi = (t: Transport, download: (url: string, o?: CallOptions) => Promise<Uint8Array>): TaskApi<RigRequest, RigBody> =>
  taskApi(t, download, RIGGING_PATH, rigBody);

export const animationsApi = (t: Transport, download: (url: string, o?: CallOptions) => Promise<Uint8Array>): TaskApi<AnimateRequest, AnimateBody> =>
  taskApi(t, download, ANIMATIONS_PATH, animateBody);

/** A finished rigging task's result, or an error naming what's missing. */
export function rigResult(task: Task): RigResult {
  const r = (task.result ?? {}) as RigResult;
  if (!r.rigged_character_glb_url) throw new MeshyError(`Meshy rigging task ${task.id} succeeded without a rigged GLB.`, { code: "no_model", category: "other", taskId: task.id, body: task });
  return r;
}

/** A finished animation task's result. */
export function animationResult(task: Task): AnimationResult {
  const r = (task.result ?? {}) as AnimationResult;
  if (!r.animation_glb_url) throw new MeshyError(`Meshy animation task ${task.id} succeeded without a GLB.`, { code: "no_model", category: "other", taskId: task.id, body: task });
  return r;
}
