/**
 * Shader patches that stack. Every fx effect that lives in a material (sway, the character light cap, an app's own
 * cloud shade) goes in through `onBeforeCompile`; {@link chainPatch} runs the new patch AFTER whatever the material
 * already does and gives the result its own program cache key, so patched and unpatched materials never share a
 * compiled program and a patch added later doesn't drop an earlier one.
 *
 * Order rule for apps: set your own `onBeforeCompile` / `customProgramCacheKey` first, then chain fx patches. If you
 * assign `onBeforeCompile` afterwards you replace the chain (three has one slot); chain your patch instead.
 */
import * as THREE from "three";

export type ShaderPatch = (shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => void;

export interface PatchHandle {
  /** Take the patch back out (the material recompiles without it). Safe to call twice. */
  undo(): void;
}

const defaultKey = THREE.Material.prototype.customProgramCacheKey;

/**
 * Add `patch` after the material's existing `onBeforeCompile`, and key its program `<previous key>|<tag>`.
 * three's default key is the patch function's source, so it is read now, before the wrapper replaces it (otherwise
 * every wrapped material would report the wrapper's source and share one program); a custom key is asked lazily.
 */
export function chainPatch(material: THREE.Material, tag: string, patch: ShaderPatch): PatchHandle {
  const before = material.onBeforeCompile;
  const beforeKey = material.customProgramCacheKey;
  const fixed = beforeKey === defaultKey ? beforeKey.call(material) : null;
  const prevKey = () => fixed ?? beforeKey.call(material);
  let active = true;
  const wrapper: ShaderPatch = (shader, renderer) => {
    before.call(material, shader, renderer);
    if (active) patch(shader, renderer);
  };
  const key = () => `${prevKey()}|${tag}${active ? "" : "-off"}`;
  material.onBeforeCompile = wrapper;
  material.customProgramCacheKey = key;
  material.needsUpdate = true;
  return {
    undo() {
      if (!active) return;
      active = false;
      // Still the outermost patch: unwind fully. Otherwise someone chained after us; the wrapper just stops patching.
      if (material.onBeforeCompile === wrapper) {
        material.onBeforeCompile = before;
        material.customProgramCacheKey = beforeKey;
      }
      material.needsUpdate = true;
    },
  };
}

/** Insert `code` right after the first `#include <chunk>` (once). Returns the source unchanged if the chunk is missing. */
export function afterChunk(source: string, chunk: string, code: string): string {
  const tag = `#include <${chunk}>`;
  return source.replace(tag, `${tag}${code}`);
}
