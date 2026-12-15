// Text to 3D (docs.meshy.ai/api/text-to-3d and /api/pricing, read 2026-12-14): a prompt in, a model out, in one
// call on API v2. A textured request names its texture model (texture_model) instead of the old preview + refine
// steps (mode, deprecated, stops working Mar 15 2027). The task is read through v2's Tasks routes
// (GET /openapi/v2/tasks/{id}), whose result sits in `output`; get and wait lift it to the top so a text-to-3D task
// reads like an image-to-3D one (model_urls, texture_urls, consumed_credits).

import type { CallOptions, Transport } from "./call.js";
import { invalid, MeshyError } from "./errors.js";
import { imageTo3dApi, MAX_TEXTURE_PROMPT, MODEL_FORMATS, POSE_MODES, TEXTURE_RESOLUTIONS, type GenerateResult, type ListOptions, type ModelFormat, type PoseMode, type Task, type Topology, type WaitOptions } from "./image-to-3d.js";
import type { TextureResolution } from "./pricing.js";

export const TEXT_TO_3D_PATH = "/openapi/v2/text-to-3d";
export const TASKS_V2_PATH = "/openapi/v2/tasks";
export const MAX_PROMPT = 800;
export const TEXT_TO_3D_PRICES_READ_ON = "2026-12-14";

/** The models Text to 3D takes (ai_model). Smart Topology ones build a clean mesh at target_polycount. */
export const TEXT_AI_MODELS = ["latest", "meshy-7.5", "meshy-7.1", "meshy-6", "meshy-6-lite", "meshy-t2", "meshy-t2.5", "meshy-t3-preview"] as const;
export type TextAiModel = (typeof TEXT_AI_MODELS)[number];
export const TEXTURE_MODELS = ["meshy-7", "meshy-n1", "meshy-6-lite"] as const;
export type TextureModel = (typeof TEXTURE_MODELS)[number];

/** target_polycount's range by how the mesh is built. */
const POLY_RANGE: Partial<Record<TextAiModel, [number, number]>> = {
  "meshy-t2.5": [100, 30_000],
  "meshy-t2": [100, 15_000],
  "meshy-t3-preview": [100, 30_000],
};

export interface TextTo3dRequest {
  /** Up to 800 characters. */
  prompt: string;
  /** Default latest (Meshy 7.5). meshy-t2.5 for a clean low-poly game asset. */
  aiModel?: TextAiModel;
  /** Default true. */
  texture?: boolean;
  /** Default meshy-7 (with PBR, a text prompt, up to 8K). */
  textureModel?: TextureModel;
  texturePrompt?: string;
  textureResolution?: TextureResolution;
  pbr?: boolean;
  /** Smart Topology: the face count to aim for; a standard model: remesh to it. */
  targetPolycount?: number;
  /** Standard models only: remesh after generation. */
  remesh?: boolean;
  topology?: Topology;
  pose?: PoseMode;
  targetFormats?: ModelFormat[];
  moderation?: boolean;
  /** Fields this package doesn't know yet, sent as given. */
  extra?: Record<string, unknown>;
}

export interface TextTo3dBody {
  prompt: string;
  ai_model: string;
  should_texture: boolean;
  texture_model?: string;
  texture_prompt?: string;
  texture_resolution?: TextureResolution;
  enable_pbr?: boolean;
  target_polycount?: number;
  should_remesh?: boolean;
  topology?: Topology;
  pose_mode?: PoseMode;
  target_formats?: ModelFormat[];
  moderation?: boolean;
  [field: string]: unknown;
}

const isSmart = (m: string) => m === "meshy-t2" || m === "meshy-t2.5" || m === "meshy-t3-preview";

export function textTo3dBody(req: TextTo3dRequest): TextTo3dBody {
  const prompt = (req.prompt ?? "").trim();
  if (!prompt) throw invalid("Text to 3D needs a prompt.");
  if (prompt.length > MAX_PROMPT) throw invalid(`The prompt is ${prompt.length} characters; Meshy takes up to ${MAX_PROMPT}.`);
  const model = req.aiModel ?? "latest";
  if (!TEXT_AI_MODELS.includes(model)) throw invalid(`Unknown model ${String(model)}: ${TEXT_AI_MODELS.join(", ")}.`);
  const texture = req.texture ?? true;
  const body: TextTo3dBody = { prompt, ai_model: model, should_texture: texture };
  if (texture) {
    const tm = req.textureModel ?? "meshy-7";
    if (!TEXTURE_MODELS.includes(tm)) throw invalid(`Unknown texture model ${String(tm)}: ${TEXTURE_MODELS.join(", ")}.`);
    body.texture_model = tm;
    if (req.texturePrompt) {
      if (tm === "meshy-n1") throw invalid("meshy-n1 textures from a reference image only: no texture prompt.");
      if (req.texturePrompt.length > MAX_TEXTURE_PROMPT) throw invalid(`The texture prompt is over ${MAX_TEXTURE_PROMPT} characters.`);
      body.texture_prompt = req.texturePrompt;
    }
    if (req.textureResolution) {
      if (!TEXTURE_RESOLUTIONS.includes(req.textureResolution)) throw invalid(`Texture resolution is ${TEXTURE_RESOLUTIONS.join(", ")}.`);
      if (req.textureResolution !== "2k" && tm !== "meshy-7") throw invalid("4k and 8k textures need the meshy-7 texture model.");
      body.texture_resolution = req.textureResolution;
    }
    if (req.pbr) {
      if (tm === "meshy-n1") throw invalid("meshy-n1 makes no PBR maps.");
      body.enable_pbr = true;
    }
  } else if (req.texturePrompt || req.textureModel || req.pbr || req.textureResolution) {
    throw invalid("Texture options need texture: true.");
  }
  if (req.targetPolycount !== undefined) {
    const n = req.targetPolycount;
    const range = isSmart(model) ? POLY_RANGE[model as TextAiModel]! : [100, 300_000];
    if (!Number.isInteger(n) || n < range[0] || n > range[1]) throw invalid(`target_polycount for ${model} is ${range[0]}–${range[1]}.`);
    body.target_polycount = n;
    if (!isSmart(model)) body.should_remesh = true; // a standard model reaches a face count only by remeshing
  }
  if (req.remesh !== undefined && !isSmart(model)) body.should_remesh = req.remesh;
  if (req.topology) {
    if (req.topology === "quad" && (model === "meshy-t2" || model === "meshy-t2.5")) throw invalid(`${model} makes triangles only.`);
    body.topology = req.topology;
  }
  if (req.pose) {
    if (!POSE_MODES.includes(req.pose)) throw invalid(`Pose is ${POSE_MODES.join(" or ")}.`);
    body.pose_mode = req.pose;
  }
  if (req.targetFormats) {
    const bad = req.targetFormats.filter((f) => !MODEL_FORMATS.includes(f));
    if (bad.length) throw invalid(`Unknown formats: ${bad.join(", ")}.`);
    body.target_formats = req.targetFormats.includes("glb") ? req.targetFormats : ["glb", ...req.targetFormats];
  }
  if (req.moderation) body.moderation = true;
  return { ...body, ...(req.extra ?? {}) };
}

/** Credits for a Text to 3D request with Meshy 7 texturing (the pricing page's 3D-generation table). */
export function textTo3dCredits(req: Pick<TextTo3dRequest, "aiModel" | "texture" | "textureResolution">): number {
  const model = req.aiModel ?? "latest";
  const textured = req.texture ?? true;
  const tier = isSmart(model) ? (model === "meshy-t3-preview" ? "t3" : "smart") : model === "meshy-6-lite" ? "smart" : "standard";
  const base = { standard: [20, 30, 35], smart: [5, 15, 20], t3: [10, 20, 25] }[tier];
  if (!textured) return base[0]!;
  return req.textureResolution === "8k" ? base[2]! : base[1]!;
}

/** A v2 task (result in `output`) read like a v1 one (result at the top). */
export function liftOutput(t: Task): Task {
  const out = (t as Task & { output?: Record<string, unknown> | null }).output;
  return out && typeof out === "object" ? ({ ...t, ...out } as Task) : t;
}

export interface TextTo3dApi {
  /** The body `create` would send, after the same checks. Sends nothing. */
  request(req: TextTo3dRequest): TextTo3dBody;
  /** **Paid.** Creates the task and answers its id. Retried only on a 429. */
  create(req: TextTo3dRequest, o?: CallOptions): Promise<string>;
  get(id: string, o?: CallOptions): Promise<Task>;
  wait(idOrTask: string | Task, o?: WaitOptions): Promise<Task>;
  list(o?: ListOptions): Promise<Task[]>;
  delete(id: string, o?: CallOptions): Promise<void>;
  /** **Paid.** create + wait + the GLB's bytes. */
  generate(req: TextTo3dRequest, o?: WaitOptions): Promise<GenerateResult>;
}

export function textTo3dApi(t: Transport, download: (url: string, o?: CallOptions) => Promise<Uint8Array>): TextTo3dApi {
  // Tasks are read on v2's Tasks routes, which answer the same statuses as v1 (wait's loop is shared).
  const tasks = imageTo3dApi(t, download, TASKS_V2_PATH);
  const create = async (req: TextTo3dRequest, o: CallOptions = {}): Promise<string> => {
    const body = textTo3dBody(req);
    const r = await t.call<{ id?: unknown; result?: unknown }>("POST", TEXT_TO_3D_PATH, { body, signal: o.signal, retry: "refused", timeoutMs: 120_000 });
    const id = r.data?.id ?? r.data?.result;
    if (typeof id !== "string" || !id) throw new MeshyError("Meshy answered the new task without an id.", { body: r.data });
    return id;
  };
  const wait = async (from: string | Task, o: WaitOptions = {}) => liftOutput(await tasks.wait(from, { ...o, onPoll: o.onPoll ? (task, ms) => o.onPoll!(liftOutput(task), ms) : undefined }));
  return {
    request: textTo3dBody,
    create,
    get: async (id, o) => liftOutput(await tasks.get(id, o)),
    wait,
    async list(o = {}) {
      const r = await t.call<Task[] | { data?: Task[] }>("GET", TASKS_V2_PATH, { signal: o.signal, query: { type: "text-to-3d", page_num: o.pageNum, page_size: o.pageSize, sort_by: o.sortBy ?? "-created_at" } });
      const list = Array.isArray(r.data) ? r.data : (r.data?.data ?? []);
      return list.map(liftOutput);
    },
    delete: tasks.delete,
    async generate(req, o = {}) {
      const id = await create(req, o);
      const task = await wait(id, o);
      const url = task.model_urls?.glb;
      if (!url) throw new MeshyError(`Meshy task ${id} succeeded without a GLB.`, { code: "no_model", category: "other", taskId: id, body: task });
      return { task, glb: await download(url, o) };
    },
  };
}
