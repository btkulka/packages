/**
 * Wind sway in the materials (Starfall's src/v2/fx.ts): a gust field travels across the map along the wind
 * (`core`'s {@link GUST}); whatever is given a sway (tree crowns, reeds, banners) leans downwind and swings as the gust
 * passes, more the higher a vertex stands on its model, with a small flutter on top. Trunks and the ground line stay
 * put. Patched into any three material's vertex shader (toon, standard, lambert, phong, basic, depth) via
 * {@link chainPatch}, so it costs no draw calls and keeps the material's light, shadows and fog. {@link swayDepth}
 * gives a mesh's shadow the same motion.
 *
 * Every swayed material reads the shared uniforms of one {@link Fx} (the default {@link FX}); the app moves its clock
 * once a frame ({@link Fx.update} or {@link Fx.setTime}). Nothing is allocated per frame.
 */
import * as THREE from "three";
import { GUST, WIND, type WindOpts } from "../core/wind.js";
import { afterChunk, chainPatch, type PatchHandle } from "./patch.js";

export type SwayBand = readonly [number, number];
/** Where on a normalised model (base 0, about 1 at the top) the sway fades in and reaches full: Starfall's oaks. */
export const DEFAULT_SWAY_BAND: SwayBand = [0.08, 0.9];

export interface FxUniforms {
  [name: string]: THREE.IUniform;
  /** Wind clock, seconds. */
  uFxTime: { value: number };
  /** Wind direction on the ground plane (world x, z), unit length. */
  uFxWind: { value: THREE.Vector2 };
  /** 1 = wind on, 0 = still. */
  uFxSwayScale: { value: number };
}

export interface Fx {
  readonly uniforms: FxUniforms;
  /** Advance the wind clock by dt seconds (× `rate`). */
  update(dtSeconds: number): void;
  /** Set the wind clock outright (idempotent: R3F components can all call it with the frame's elapsed time). */
  setTime(seconds: number): void;
  /** Point the wind (normalised here); `core`'s wind maths should be given the same direction. */
  setWind(wind: Pick<WindOpts, "dirX" | "dirY">): void;
  /** Wind on (1), off (0) or anything between. */
  setSwayScale(scale: number): void;
  /** Make a material sway with this wind: see {@link swayMaterial}. */
  sway(material: THREE.Material, strength: number, band?: SwayBand): SwayHandle;
  /** A depth material with the same sway, for `mesh.customDepthMaterial`: see {@link swayDepth}. */
  swayDepth(strength: number, band?: SwayBand): THREE.MeshDepthMaterial;
}

export interface SwayHandle extends PatchHandle {
  /** This material's lean at the top of the model (own units); change `.value` any time. */
  readonly strength: { value: number };
  /** This material's band; change `.value` any time. */
  readonly band: { value: THREE.Vector2 };
}

const num = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n));

export const SWAY_VERTEX_HEAD = `
uniform float uFxTime;
uniform vec2 uFxWind;
uniform float uFxSwayScale;
uniform float uFxSway;
uniform vec2 uFxSwayBand;`;

/** Leans `transformed` downwind, in the instance's own space, by how high the vertex stands on the model. */
export const SWAY_VERTEX_BODY = `
{
  #ifdef USE_INSTANCING
    mat3 fxIm = mat3(instanceMatrix);
    vec3 fxOrg = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  #else
    mat3 fxIm = mat3(1.0);
    vec3 fxOrg = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  #endif
  float fxW = smoothstep(uFxSwayBand.x, uFxSwayBand.y, position.y);
  fxW *= fxW;
  // The gust field: bands crossing the island along the wind, broken up across it.
  float fxAlong = dot(fxOrg.xz, uFxWind);
  float fxAcross = dot(fxOrg.xz, vec2(-uFxWind.y, uFxWind.x));
  float fxGust = 0.5 + 0.5 * sin(fxAlong * ${num(GUST.along)} - uFxTime * ${num(GUST.alongSpeed)}) * sin(fxAcross * ${num(GUST.across)} + uFxTime * ${num(GUST.acrossSpeed)} + ${num(GUST.acrossPhase)});
  float fxSwing = sin(uFxTime * ${num(GUST.swingRate)} + fxOrg.x * ${num(GUST.swingX)} + fxOrg.z * ${num(GUST.swingZ)}) * (${num(GUST.calm)} + ${num(1 - GUST.calm)} * fxGust) + ${num(GUST.lean)} * fxGust;
  float fxFlutter = sin(uFxTime * 4.3 + position.x * 9.0 + position.z * 7.0 + fxOrg.x) * 0.14 * fxGust;
  vec3 fxDir = normalize(transpose(fxIm) * vec3(uFxWind.x, 0.0, uFxWind.y));
  float fxAmt = uFxSway * uFxSwayScale * fxW;
  transformed += fxDir * (fxAmt * (fxSwing + fxFlutter));
  transformed.y -= fxAmt * abs(fxSwing) * 0.18; // it bows a little as it leans
}`;

type Tagged = THREE.Material & { userData: { fxSway?: SwayHandle } };

/** A set of shared wind uniforms and the patches that read them. `rate`: wind seconds per real second (Starfall 1). */
export function createFx(opts: { wind?: Pick<WindOpts, "dirX" | "dirY">; rate?: number } = {}): Fx {
  const rate = opts.rate ?? 1;
  const w = opts.wind ?? WIND;
  const uniforms: FxUniforms = {
    uFxTime: { value: 0 },
    uFxWind: { value: new THREE.Vector2(w.dirX, w.dirY).normalize() },
    uFxSwayScale: { value: 1 },
  };

  const patchWith = (material: THREE.Material, strength: number, band: SwayBand): SwayHandle => {
    const s = { value: strength };
    const b = { value: new THREE.Vector2(band[0], band[1]) };
    const handle = chainPatch(material, "fx-sway", (shader) => {
      shader.uniforms.uFxTime = uniforms.uFxTime;
      shader.uniforms.uFxWind = uniforms.uFxWind;
      shader.uniforms.uFxSwayScale = uniforms.uFxSwayScale;
      shader.uniforms.uFxSway = s;
      shader.uniforms.uFxSwayBand = b;
      shader.vertexShader = afterChunk(afterChunk(shader.vertexShader, "common", SWAY_VERTEX_HEAD), "begin_vertex", SWAY_VERTEX_BODY);
    });
    return { undo: handle.undo, strength: s, band: b };
  };

  const fx: Fx = {
    uniforms,
    update(dt) {
      uniforms.uFxTime.value += dt * rate;
    },
    setTime(t) {
      uniforms.uFxTime.value = t * rate;
    },
    setWind(wind) {
      uniforms.uFxWind.value.set(wind.dirX, wind.dirY).normalize();
    },
    setSwayScale(scale) {
      uniforms.uFxSwayScale.value = scale;
    },
    sway(material, strength, band = DEFAULT_SWAY_BAND) {
      const m = material as Tagged;
      const had = m.userData.fxSway;
      if (had) {
        had.strength.value = strength;
        had.band.value.set(band[0], band[1]);
        return had;
      }
      const h = patchWith(m, strength, band);
      const handle: SwayHandle = {
        strength: h.strength,
        band: h.band,
        undo() {
          h.undo();
          if (m.userData.fxSway === handle) delete m.userData.fxSway;
        },
      };
      m.userData.fxSway = handle;
      return handle;
    },
    swayDepth(strength, band = DEFAULT_SWAY_BAND) {
      const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      fx.sway(depth, strength, band);
      return depth;
    },
  };
  return fx;
}

/** The default wind (Starfall's): what {@link swayMaterial}, {@link swayDepth} and {@link updateFx} use. */
export const FX: Fx = createFx();

/**
 * Make a material sway. `strength` is the lean at the top of the model in its own units (an instance's scale
 * multiplies it); `band` is where on the normalised model the sway fades in and reaches full. Chains after any
 * existing `onBeforeCompile` and program key; a second call on the same material just updates strength and band.
 * The handle's `undo()` takes it back out.
 */
export function swayMaterial(material: THREE.Material, strength: number, band: SwayBand = DEFAULT_SWAY_BAND, fx: Fx = FX): SwayHandle {
  return fx.sway(material, strength, band);
}

/** A depth material with the same sway, for `mesh.customDepthMaterial`, so the shadow moves with the leaves. */
export function swayDepth(strength: number, band: SwayBand = DEFAULT_SWAY_BAND, fx: Fx = FX): THREE.MeshDepthMaterial {
  return fx.swayDepth(strength, band);
}

/** Once a frame: advance the default wind's clock. */
export function updateFx(dtSeconds: number): void {
  FX.update(dtSeconds);
}
