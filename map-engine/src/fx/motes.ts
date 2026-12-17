/**
 * Drifting motes in three.js: fireflies, snow, embers (Starfall's Stillfall weathers) riding `core`'s flow field.
 * One THREE.Points (one draw call) of soft sprites sized in world units; fireflies and embers glow additively and fade
 * out by day (Starfall keeps ~12 % of them at noon, sparser and dimmer), snow is drawn normally and shows all day.
 *
 * The motes live in a box that follows the focus (the camera's target): they wrap round it as it pans, so the weather
 * is always around what you're looking at. Optional hooks set the ground under each mote and where they show at all
 * (a mask, e.g. the forest share under it, so fireflies only hang over woods). Nothing is allocated per frame.
 *
 * Determinism: the field is seeded (`seed`), so every client sees the same weather for the same seed and focus path.
 */
import * as THREE from "three";
import { createMoteField, MOTE_PRESETS, type MoteField, type MoteKind, type MotePreset, type RGB } from "../core/flow.js";
import type { Vec3Like } from "./lights.js";
import { radialTexture } from "./textures.js";

export interface MotesOptions {
  /** A Starfall weather or your own preset. Default fireflies. */
  kind?: MoteKind | MotePreset;
  /** Fixes the weather. Default 1. */
  seed?: number;
  /** Overrides the preset's count. */
  count?: number;
  /** Overrides the palette: one colour or several (a mote picks one). sRGB, as you'd write it in CSS. */
  color?: THREE.ColorRepresentation | readonly THREE.ColorRepresentation[];
  /** Overrides the blink depth (0 steady … 1). */
  blink?: number;
  /** World units per field unit: the flow field's scale (its eddies are 24 field units across). Default 0.02. */
  unit?: number;
  /** Half the width of the box round the focus, and its height above the ground, world units. Default 10 and 2.5. */
  radius?: number;
  height?: number;
  /** A mote's sprite size in world units per preset size unit (× its glow). Default 0.035. */
  pointSize?: number;
  /** Peak opacity. Default 1 for glowing kinds, 0.92 for snow. */
  opacity?: number;
  /** Share of glowing motes left at full day (0 = night only). Default 0.12 for glowing kinds, 1 for snow. */
  dayKeep?: number;
  /** How fast motes move, fall or rise, and bob, relative to the defaults (`core`'s MoteFieldOptions). */
  speed?: number;
  fall?: number;
  bob?: number;
  /** Ground height under world (x, z). Default the focus's height. */
  groundAt?: (x: number, z: number) => number;
  /** 0 … 1: how much motes show at world (x, z) (they still fly there, unseen). Default everywhere. */
  mask?: (x: number, z: number) => number;
  /** The sprite (white, alpha falloff). Default `radialTexture()`. */
  texture?: THREE.Texture;
  renderOrder?: number;
}

export interface Motes {
  readonly points: THREE.Points;
  /** The simulation underneath (positions in field units). */
  readonly field: MoteField;
  /** Once a frame: dt seconds, the focus (world position the box follows), night factor 0 day … 1 night (default 1). */
  update(dtSeconds: number, focus: Vec3Like, night?: number): void;
  dispose(): void;
}

const VERTEX = /* glsl */ `
attribute float size;
attribute float alpha;
attribute vec3 color;
varying vec3 vCol;
varying float vAlpha;
uniform float uScale;
void main() {
  vCol = color;
  vAlpha = alpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  // World-unit size: projectionMatrix[1][1] is cot(fov/2) (perspective) or 1/halfHeight (ortho).
  gl_PointSize = size * projectionMatrix[1][1] * uScale / gl_Position.w;
}`;

const FRAGMENT = /* glsl */ `
varying vec3 vCol;
varying float vAlpha;
uniform sampler2D uMap;
void main() {
  float a = texture2D(uMap, gl_PointCoord).a * vAlpha;
#ifdef ADDITIVE
  gl_FragColor = vec4(vCol * a, 1.0);
#else
  if (a < 0.004) discard;
  gl_FragColor = vec4(vCol, a);
#endif
}`;

const srgb = (c: THREE.ColorRepresentation): RGB => {
  const out = { r: 0, g: 0, b: 0 };
  new THREE.Color(c).getRGB(out, THREE.SRGBColorSpace);
  return [out.r * 255, out.g * 255, out.b * 255];
};

/** The preset `opts` describe: the kind with its overrides applied. */
export function motePreset(opts: Pick<MotesOptions, "kind" | "count" | "color" | "blink"> = {}): MotePreset {
  const base = typeof opts.kind === "object" ? opts.kind : MOTE_PRESETS[opts.kind ?? "fireflies"];
  const colors = opts.color === undefined ? null : Array.isArray(opts.color) ? opts.color : [opts.color as THREE.ColorRepresentation];
  return {
    ...base,
    count: opts.count ?? base.count,
    twinkle: opts.blink ?? base.twinkle,
    palette: colors && colors.length ? colors.map(srgb) : base.palette,
  };
}

/** Motes drifting round a focus. Add once; call `update` every frame. */
export function createMotes(scene: THREE.Object3D, opts: MotesOptions = {}): Motes {
  const preset = motePreset(opts);
  const unit = opts.unit ?? 0.02;
  const field = createMoteField({
    preset,
    seed: opts.seed ?? 1,
    mode: "world",
    radius: (opts.radius ?? 10) / unit,
    boxHeight: (opts.height ?? 2.5) / unit,
    speed: opts.speed,
    fall: opts.fall,
    bob: opts.bob,
  });
  const N = field.count;
  const additive = preset.additive;
  const pointSize = opts.pointSize ?? 0.035;
  const opacity = opts.opacity ?? (additive ? 1 : 0.92);
  const dayKeep = Math.min(1, Math.max(0, opts.dayKeep ?? (additive ? 0.12 : 1)));
  const ownTexture = !opts.texture;
  const texture = opts.texture ?? radialTexture();

  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const size = new Float32Array(N);
  const alpha = new Float32Array(N);
  const geo = new THREE.BufferGeometry();
  const attr = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
  const posAttr = attr(pos, 3), colAttr = attr(col, 3), sizeAttr = attr(size, 1), alphaAttr = attr(alpha, 1);
  geo.setAttribute("position", posAttr);
  geo.setAttribute("color", colAttr);
  geo.setAttribute("size", sizeAttr);
  geo.setAttribute("alpha", alphaAttr);

  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 1 }, uMap: { value: texture } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    defines: additive ? { ADDITIVE: "" } : {},
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    toneMapped: false,
  });
  const points = new THREE.Points(geo, mat);
  points.name = "map-engine motes";
  points.frustumCulled = false;
  points.renderOrder = opts.renderOrder ?? 4;
  const bufferSize = new THREE.Vector2();
  points.onBeforeRender = (r) => {
    r.getDrawingBufferSize(bufferSize);
    mat.uniforms.uScale!.value = bufferSize.y * 0.5;
  };
  scene.add(points);

  // Palette in 0 … 1 (sRGB, written straight out like the light rig's glows).
  const pal = preset.palette.map(([r, g, b]) => [r / 255, g / 255, b / 255] as const);
  const groundAt = opts.groundAt;
  const mask = opts.mask;

  const update = (dt: number, focus: Vec3Like, night = 1) => {
    field.setCenter(focus.x / unit, focus.z / unit);
    field.step(dt);
    const daylight = 1 - Math.min(1, Math.max(0, night));
    // Glowing kinds wash out by day: fewer of them (the same ones drop out every frame: no flicker) and dimmer.
    const dayFade = additive ? 1 - (1 - dayKeep) * daylight : 1;
    const baseY = focus.y;
    for (let i = 0; i < N; i++) {
      const wx = field.x[i]! * unit;
      const wz = field.y[i]! * unit;
      pos[i * 3] = wx;
      pos[i * 3 + 1] = (groundAt ? groundAt(wx, wz) : baseY) + field.h[i]! * unit;
      pos[i * 3 + 2] = wz;
      let br = 0;
      if (!(additive && i / N > dayFade)) {
        br = field.brightness(i) * dayFade;
        if (br > 0.02 && mask) br *= Math.min(1, Math.max(0, mask(wx, wz)));
      }
      if (br <= 0.02) {
        alpha[i] = 0;
        size[i] = 0;
        continue;
      }
      const c = pal[Math.round(field.colorT[i]! * (pal.length - 1))]!;
      // Starfall's hot highlight: the brightest motes whiten at the core.
      const hot = br > 0.7 ? Math.min(1, (br - 0.7) * 3 * 0.7) : 0;
      col[i * 3] = c[0] + (1 - c[0]) * hot;
      col[i * 3 + 1] = c[1] + (1 - c[1]) * hot;
      col[i * 3 + 2] = c[2] + (245 / 255 - c[2]) * hot;
      alpha[i] = Math.min(1, br) * opacity;
      size[i] = field.size[i]! * preset.glow * pointSize;
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    alphaAttr.needsUpdate = true;
  };

  return {
    points,
    field,
    update,
    dispose() {
      points.removeFromParent();
      geo.dispose();
      mat.dispose();
      if (ownTexture) texture.dispose();
    },
  };
}
