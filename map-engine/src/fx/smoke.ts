/**
 * Chimney smoke (Starfall's src/v2/smoke.ts): soft puffs rise from each emitter, merge into a column, then drift with
 * the wind (`core`'s {@link WIND} by default) and thin out. Every puff of every emitter is one InstancedMesh of
 * camera-facing cards (one draw call) carrying a cloud texture, turned and squashed per puff so no two look alike.
 * It darkens toward night instead of glowing. The instance count is fixed (emitters × puffs) and nothing is
 * allocated per frame.
 */
import * as THREE from "three";
import { WIND, type WindOpts } from "../core/wind.js";
import type { Vec3Like } from "./lights.js";
import { puffTexture } from "./textures.js";

export interface SmokeOptions {
  /** Puffs per emitter, a puff's life in seconds, how far it rises and drifts (world units). Starfall 14, 5.5, 2.1, 1.7. */
  puffs?: number;
  life?: number;
  rise?: number;
  drift?: number;
  /** A card's half-width leaving the emitter and at the end of its life. Starfall 0.07 → 0.42. */
  r0?: number;
  r1?: number;
  /** Peak opacity (smoke is faint). Starfall 0.55. */
  peak?: number;
  /** Smoke colour by day and at full night. */
  dayColor?: THREE.ColorRepresentation;
  nightColor?: THREE.ColorRepresentation;
  /** The direction it drifts (ground x, z). Default Starfall's wind. */
  wind?: Pick<WindOpts, "dirX" | "dirY">;
  /** The puff card's texture (or a factory). Default Starfall's canvas puff with a DOM, a data-drawn one without. */
  texture?: THREE.Texture | (() => THREE.Texture);
  /** The camera the cards face when `update` isn't given one. */
  camera?: THREE.Camera;
  renderOrder?: number;
}

export interface Smoke {
  /** The one instanced mesh (hide it to switch smoke off). */
  readonly mesh: THREE.InstancedMesh;
  /** Once a frame: dt seconds, night factor 0 … 1, the camera the cards face (default `opts.camera`). */
  update(dtSeconds: number, night: number, camera?: THREE.Camera): void;
  dispose(): void;
}

const frac = (v: number) => ((v % 1) + 1) % 1;
const smooth = (e0: number, e1: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Smoke from each emitter (world positions of chimney tops, fires, forges). Null when there are none. */
export function createSmoke(scene: THREE.Object3D, emitters: readonly Vec3Like[], opts: SmokeOptions = {}): Smoke | null {
  if (!emitters.length) return null;
  const PUFFS = opts.puffs ?? 14;
  const LIFE = opts.life ?? 5.5;
  const RISE = opts.rise ?? 2.1;
  const DRIFT = opts.drift ?? 1.7;
  const R0 = opts.r0 ?? 0.07;
  const R1 = opts.r1 ?? 0.42;
  const PEAK = opts.peak ?? 0.55;
  const DAY = new THREE.Color(opts.dayColor ?? new THREE.Color(0.96, 0.94, 0.9));
  const NIGHT = new THREE.Color(opts.nightColor ?? new THREE.Color(0.2, 0.22, 0.3));
  const wind = opts.wind ?? WIND;
  const wl = Math.hypot(wind.dirX, wind.dirY) || 1;
  const wx = wind.dirX / wl;
  const wz = wind.dirY / wl;
  const tops = emitters.map((e) => ({ x: e.x, y: e.y, z: e.z }));

  const count = tops.length * PUFFS;
  const geo = new THREE.PlaneGeometry(2, 2);
  const fade = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
  fade.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aFade", fade);
  const ownTexture = !(opts.texture instanceof THREE.Texture);
  const map = opts.texture instanceof THREE.Texture ? opts.texture : (opts.texture ?? puffTexture)();
  const mat = new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, fog: true });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aFade;\nvarying float vFade;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFade = aFade;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vFade;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= vFade;");
  };
  mat.customProgramCacheKey = () => "map-engine-smoke-1";
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = opts.renderOrder ?? 2;
  scene.add(mesh);

  // Each emitter starts at its own point in the cycle so the plumes don't pulse together.
  const offsets = tops.map((c) => frac(Math.sin(c.x * 12.9898 + c.z * 78.233) * 43758.5453));
  // Per puff slot: a fixed spin, squash and grey (so the column isn't stamped).
  const spin = new Float32Array(count);
  const squash = new Float32Array(count);
  const grey = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    spin[i] = frac(Math.sin(i * 91.7) * 4375.85) * Math.PI * 2;
    squash[i] = 0.72 + frac(Math.sin(i * 37.3) * 9182.1) * 0.22;
    grey[i] = 0.92 + frac(Math.sin(i * 17.9) * 5123.7) * 0.1;
  }
  const m = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  const facing = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const tint = new THREE.Color();
  let time = 0;

  const update = (dt: number, night: number, camera: THREE.Camera | undefined = opts.camera) => {
    time += dt;
    if (camera) facing.copy(camera.quaternion);
    else facing.identity();
    const base = tint.copy(DAY).lerp(NIGHT, Math.min(1, Math.max(0, night)));
    const br = base.r, bg = base.g, bb = base.b;
    let i = 0;
    for (let c = 0; c < tops.length; c++) {
      const top = tops[c]!;
      for (let k = 0; k < PUFFS; k++, i++) {
        // 0 → 1 over a puff's life; puffs are spread evenly through the cycle.
        const t = frac(time / LIFE + k / PUFFS + offsets[c]!);
        // Straight up at first (a column), then bending downwind.
        const drift = Math.pow(t, 1.8) * DRIFT;
        const side = (frac(k * 0.618 + c * 0.37) - 0.5) * 0.18;
        const wobble = side * Math.sqrt(t) + Math.sin(time * 1.3 + k * 2.1 + c) * 0.05 * t;
        at.set(top.x + wx * drift + wz * wobble, top.y + 0.02 + Math.pow(t, 0.85) * RISE, top.z + wz * drift - wx * wobble);
        const r = R0 + (R1 - R0) * Math.sqrt(t);
        scale.set(r * (1 + t * 0.35), r * squash[i]!, 1);
        roll.setFromAxisAngle(zAxis, spin[i]! + t * 0.6);
        q.copy(facing).multiply(roll);
        m.compose(at, q, scale);
        mesh.setMatrixAt(i, m);
        fade.setX(i, smooth(0, 0.035, t) * (1 - smooth(0.4, 1, t)) * PEAK);
        const g = grey[i]!;
        mesh.setColorAt(i, tint.setRGB(br * g, bg * g, bb * g * 0.98));
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    fade.needsUpdate = true;
  };

  return {
    mesh,
    update,
    dispose() {
      mesh.removeFromParent();
      mesh.dispose();
      geo.dispose();
      mat.dispose();
      if (ownTexture) map.dispose();
    },
  };
}
