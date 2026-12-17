/**
 * Characters stay readable beside a lamp at night (Starfall's src/v2/charLight.ts). Point lights fall off as 1/d², so
 * a figure a hand's width from a lamp takes many times its light and clips to white. This caps the DIRECT light a
 * material takes: up to `knee` (Starfall 0.85) it's untouched, above that it rolls off smoothly toward 1, so sun and
 * moon look the same and a lamp still lights a face warmly without bleaching it. Works on any lit material whose
 * fragment shader has `lights_fragment_end` (toon, lambert, phong, standard). Chains like every fx patch.
 */
import * as THREE from "three";
import { chainPatch, type PatchHandle } from "./patch.js";

const num = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export const capGlsl = (knee = 0.85) =>
  "#include <lights_fragment_end>\n" +
  `reflectedLight.directDiffuse = reflectedLight.directDiffuse / (1.0 + max(reflectedLight.directDiffuse - vec3(${num(knee)}), vec3(0.0)));`;

type Tagged = THREE.Material & { userData: { fxCap?: PatchHandle } };

/** Chain the cap onto one material (once; later calls return the same handle). */
export function capDirectLight(material: THREE.Material, knee = 0.85): PatchHandle {
  const m = material as Tagged;
  if (m.userData.fxCap) return m.userData.fxCap;
  const glsl = capGlsl(knee);
  const h = chainPatch(m, "fx-char-cap", (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace("#include <lights_fragment_end>", glsl);
  });
  const handle: PatchHandle = {
    undo() {
      h.undo();
      if (m.userData.fxCap === handle) delete m.userData.fxCap;
    },
  };
  m.userData.fxCap = handle;
  return handle;
}

/** Cap every mesh material under an object (a villager, a token, a held tool). */
export function capDirectLights(root: THREE.Object3D, knee = 0.85): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) capDirectLight(mat, knee);
  });
}
