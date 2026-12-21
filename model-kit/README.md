# @btkulka/model-kit

Each ModelGenerator accepts a prompt, an optional base64 reference image with MIME type and an optional AbortSignal. It returns GLB bytes and provider metadata. Generation and chat selection are independent.

```ts
import { astra, meshy } from "@btkulka/model-kit";
const generators = [meshy(() => process.env.MESHY_API_KEY), astra()];
const generator = generators.find(g => g.id === "chatgpt")!;
const request = { prompt: "A teal tabletop radio with brass knobs" };
console.log(generator.estimate(request));
const { glb, scene } = await generator.generate(request);
```

Astra uses Codex and local Blender. It proposes a bounded JSON scene of named solid parts, transforms and materials. A fixed Blender script exports the scene. No generated Python is executed. Best for stylized props and geometric shapes. No rigging, UV texture generation or animation. Use `astra(modelId)` to specify a different compatible model.

Meshy uses the existing meshy-client. With an image, the prompt guides texture. Without an image it describes the entire object. Check `estimate` and obtain spending confirmation before `generate`. Stopping local polling does not reverse a submitted Meshy charge. The existing meshy-3d CLI still handles batches, multi-view, rigging and its own spend records.

Build chatgpt-kit, blender-kit and meshy-client first. Run `npm test` for offline validation and estimate checks.
