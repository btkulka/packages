// Anima (CircleStone Labs + Comfy Org, 2B) text-to-image graph.
//
// Anima is not a checkpoint: the diffusion model, its Qwen3 0.6B text encoder and the
// Qwen-Image VAE are three files, so it cannot go through buildTextToImageWorkflow's
// CheckpointLoaderSimple. The node classes, the CLIPLoader type and the plain
// EmptyLatentImage mirror ComfyUI's stock template (image_anima_preview.json), which
// adds no ModelSamplingAuraFlow: the model's own shift (3.0) applies.
//
// Base and Aesthetic run at 25-30 steps, CFG 4-5. Turbo runs at 8 steps, CFG 1, and at
// CFG 1 ComfyUI skips the negative pass, so negativePrompt has no effect there.

import type { LoraSpec } from "./workflow.js";

export interface AnimaWorkflowParams {
  /** Diffusion model as UNETLoader lists it (models/diffusion_models). */
  unetName: string;
  /** Text encoder (models/text_encoders): qwen_3_06b_base.safetensors. */
  clipName: string;
  /** VAE (models/vae): qwen_image_vae.safetensors. */
  vaeName: string;
  positivePrompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  steps: number;
  cfg: number;
  sampler: string;
  scheduler: string;
  seed: number;
  /** Anima LoRAs only: SDXL/Illustrious LoRAs do not load on this architecture. */
  loras: LoraSpec[];
  filenamePrefix: string;
}

type Node = { class_type: string; inputs: Record<string, unknown> };

/**
 * Build a ComfyUI prompt graph for Anima text-to-image with optional LoRA stacking:
 *   UNETLoader + CLIPLoader + VAELoader -> [LoraLoader...] -> CLIPTextEncode (pos/neg) -> KSampler -> VAEDecode -> SaveImage
 */
export function buildAnimaWorkflow(p: AnimaWorkflowParams): Record<string, Node> {
  const nodes: Record<string, Node> = {};
  let nextId = 1;
  const id = () => String(nextId++);

  const unetId = id();
  nodes[unetId] = {
    class_type: "UNETLoader",
    inputs: { unet_name: p.unetName, weight_dtype: "default" },
  };

  const clipId = id();
  nodes[clipId] = {
    class_type: "CLIPLoader",
    inputs: { clip_name: p.clipName, type: "stable_diffusion", device: "default" },
  };

  const vaeId = id();
  nodes[vaeId] = { class_type: "VAELoader", inputs: { vae_name: p.vaeName } };

  // Chain LoRAs: each consumes the previous (model, clip) pair and outputs a new one.
  let modelSrc: [string, number] = [unetId, 0];
  let clipSrc: [string, number] = [clipId, 0];

  for (const lora of p.loras) {
    const lid = id();
    nodes[lid] = {
      class_type: "LoraLoader",
      inputs: {
        lora_name: lora.filename,
        strength_model: lora.strength,
        strength_clip: lora.strengthClip ?? lora.strength,
        model: modelSrc,
        clip: clipSrc,
      },
    };
    modelSrc = [lid, 0];
    clipSrc = [lid, 1];
  }

  const posId = id();
  nodes[posId] = {
    class_type: "CLIPTextEncode",
    inputs: { text: p.positivePrompt, clip: clipSrc },
  };

  const negId = id();
  nodes[negId] = {
    class_type: "CLIPTextEncode",
    inputs: { text: p.negativePrompt, clip: clipSrc },
  };

  const latentId = id();
  nodes[latentId] = {
    class_type: "EmptyLatentImage",
    inputs: { width: p.width, height: p.height, batch_size: 1 },
  };

  const samplerId = id();
  nodes[samplerId] = {
    class_type: "KSampler",
    inputs: {
      seed: p.seed,
      steps: p.steps,
      cfg: p.cfg,
      sampler_name: p.sampler,
      scheduler: p.scheduler,
      denoise: 1.0,
      model: modelSrc,
      positive: [posId, 0],
      negative: [negId, 0],
      latent_image: [latentId, 0],
    },
  };

  const decodeId = id();
  nodes[decodeId] = {
    class_type: "VAEDecode",
    inputs: { samples: [samplerId, 0], vae: [vaeId, 0] },
  };

  const saveId = id();
  nodes[saveId] = {
    class_type: "SaveImage",
    inputs: { images: [decodeId, 0], filename_prefix: p.filenamePrefix },
  };

  return nodes;
}
