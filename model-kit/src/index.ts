import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { findBlender, runBlender } from "@btkulka/blender-kit";
import { codexAgent } from "@btkulka/chatgpt-kit";
import { createMeshyClient, estimateCredits, textTo3dCredits } from "@btkulka/meshy-client";
import { exporter, instructions, schema, validateScene } from "./scene.js";

export interface ModelRequest {
  prompt?: string;
  image?: { mime: string; data: string };
  signal?: AbortSignal;
}
export interface ModelResult {
  glb: Uint8Array;
  model: string;
  credits?: number;
  taskId?: string;
  scene?: unknown;
}
export interface ModelGenerator {
  id: string;
  estimate(request: ModelRequest): string;
  generate(request: ModelRequest): Promise<ModelResult>;
}

export function meshy(apiKey: () => string | undefined): ModelGenerator {
  return {
    id: "meshy",
    estimate: r => (r.image ? estimateCredits({ shouldTexture: true }).credits :
      textTo3dCredits({ texture: true })) + " Meshy credits (estimate)",
    async generate(r) {
      const key = apiKey();
      if (!key) throw new Error("Add a Meshy key in Settings › Credentials.");
      const client = createMeshyClient({ apiKey: key });
      const { task, glb } = r.image ?
        await client.imageTo3d.generate({ image: "data:" + r.image.mime + ";base64," + r.image.data,
          shouldTexture: true, texturePrompt: r.prompt || undefined }, { signal: r.signal }) :
        await client.textTo3d.generate({ prompt: r.prompt ?? "", texture: true }, { signal: r.signal });
      return { glb, model: "meshy-latest", taskId: task.id, credits: task.consumed_credits };
    },
  };
}

export function astra(model = "gpt-6.3-astra"): ModelGenerator {
  return {
    id: "chatgpt",
    estimate: () => "Uses ChatGPT via Codex and local Blender",
    async generate(r) {
      if (!r.prompt?.trim() && !r.image) throw new Error("Describe a model or provide a reference.");
      r.signal?.throwIfAborted();
      const blender = findBlender().path;
      const dir = await mkdtemp(join(tmpdir(), "astra-model-"));
      try {
        let raw = "";
        const session = codexAgent({ instructions, outputSchema: schema }).connect({
          chatId: "model", cwd: dir, model, approve: async () => false,
          emit: e => { if (e.type === "message") raw = e.text; },
        });
        const stop = () => session.close();
        const timer = setTimeout(stop, 600_000);
        r.signal?.addEventListener("abort", stop, { once: true });
        try {
          r.signal?.throwIfAborted();
          await session.ready;
          await session.turn([
            ...(r.image ? [{ type: "image" as const, ...r.image }] : []),
            { type: "text", text: r.prompt || "Model the object in this reference." },
          ], model);
        } finally {
          clearTimeout(timer);
          r.signal?.removeEventListener("abort", stop);
          session.close();
        }
        const scene = validateScene(raw);
        const script = join(dir, "export.py"), src = join(dir, "parts.json"), dst = join(dir, "asset.glb");
        await writeFile(script, exporter);
        await writeFile(src, JSON.stringify(scene));
        await runBlender(script, [src, dst], { blender, signal: r.signal });
        const glb = await readFile(dst);
        if (glb.toString("ascii", 0, 4) !== "glTF" || glb.readUInt32LE(8) !== glb.length) throw new Error("Blender returned an invalid GLB.");
        return { glb, model, scene };
      } finally { await rm(dir, { recursive: true, force: true }); }
    },
  };
}
