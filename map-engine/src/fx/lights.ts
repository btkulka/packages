/**
 * Many lights cheaply (Starfall's src/v2/lighting.ts, without its cottages, props or idol):
 *
 *   - every source gets a soft additive glow (one THREE.Points, one draw call, sized in world units) and a pool of
 *     light on the ground under it (one InstancedMesh of additive discs);
 *   - only the `realLights` sources nearest a focus point (the camera's target) also get a real PointLight, reassigned
 *     as the focus moves. The pool is fixed: PointLights are made once and never added or removed, so the lit
 *     materials never recompile; unused ones sit at intensity 0;
 *   - optionally `shadowLights` more that cast shadows, given to the nearest sources that may cast them (flames).
 *
 * Everything follows a night factor (0 day … 1 night): flames are off by day and flicker a little, kinds with their
 * own level function (Starfall's crystals pulse and glow faintly all day) do their own thing. The app says where
 * light comes from ({@link LightSource}: windows, lamps, settlements at night) and what the night is.
 */
import * as THREE from "three";
import { radialTexture } from "./textures.js";

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface LightSource {
  /** The glow's centre (and the real light's position), world units. */
  pos: Vec3Like;
  color: THREE.ColorRepresentation;
  /** Radius of the light pool on the ground, world units. */
  radius: number;
  /** Real-light strength when one is assigned (Starfall: window 2.2, door 3.5, lantern 5, crystal 2.5). Default 3. */
  intensity?: number;
  /** Picks the level function (`levels`) and the default for `shadow`. Default "flame". */
  kind?: string;
  /** Where the pool lies. Default straight under `pos` at `groundAt(x, z)` (+0.03), or at `pos` itself. */
  ground?: Vec3Like;
  /** Glow sprite size, world units. Default 0.42 × radius. */
  glow?: number;
  /** The real light's reach. Default the rig's `range`. */
  range?: number;
  /** May take a shadow-casting light. Default: every kind but "crystal" and "eye". */
  shadow?: boolean;
  /** Flicker phase. Default a hash of the position (Starfall's). */
  phase?: number;
}

/** How bright a source is now (0 … ~1.3) for a night factor, a clock in seconds and the source's phase. */
export type LightLevel = (night: number, time: number, phase: number) => number;

const flameFlicker = (time: number, phase: number) => 1 + 0.07 * Math.sin(time * 13 + phase) + 0.05 * Math.sin(time * 7.3 + phase * 2.1);

/** Starfall's light behaviours by kind. Anything not listed behaves as "flame". */
export const DEFAULT_LEVELS: Record<string, LightLevel> = {
  flame: (n, t, ph) => n * flameFlicker(t, ph),
  window: (n, t, ph) => n * (0.85 + 0.15 * (flameFlicker(t, ph) - 0.88)),
  crystal: (n, t, ph) => (0.12 + 0.88 * n) * (1 + 0.18 * Math.sin(t * 1.3 + ph)),
  eye: (n, t, ph) => n * 0.8 * (1 + 0.1 * Math.sin(t * 0.9 + ph)),
};

export interface LightRigOptions {
  /** Where the rig's group goes (keep that parent untransformed: positions are world positions). */
  scene: THREE.Object3D;
  sources: readonly LightSource[];
  /** Plain PointLights shared by the nearest sources. Default 6 (Starfall's). */
  realLights?: number;
  /** Shadow-casting PointLights for the nearest flames (each renders the scene six times). Default 0; Starfall uses 2. */
  shadowLights?: number;
  shadowMapSize?: number;
  /** A shadow light only goes to a source within this distance of the focus. Default 14. */
  shadowReach?: number;
  /** Real lights' reach and decay. Defaults 5 and 2. */
  range?: number;
  decay?: number;
  /** Ground height for pools when a source has no `ground`. */
  groundAt?: (x: number, z: number) => number;
  /** Shares of each part's brightness (Starfall's night levels: pool 0.13, glow 0.55, light 0.26). */
  poolGain?: number;
  glowGain?: number;
  lightGain?: number;
  /** Level functions by kind, merged over {@link DEFAULT_LEVELS}. */
  levels?: Record<string, LightLevel>;
  /** The glow and pool falloff texture. Default a 64 px radial (no DOM needed). */
  texture?: THREE.Texture;
  /** Re-sort which sources are nearest when the focus has moved this far. Default 1. */
  resortDistance?: number;
}

export interface LightRig {
  /** Everything the rig adds (glows, pools, lights), in `scene`. */
  readonly group: THREE.Group;
  /** The fixed light pool: the plain lights, then the shadow-casting ones. Never changes length. */
  readonly lights: readonly THREE.PointLight[];
  readonly glows: THREE.Points;
  readonly pools: THREE.InstancedMesh;
  /** Sources by kind. */
  readonly counts: Readonly<Record<string, number>>;
  /** Replace the sources (glow and pool buffers grow if needed; the PointLights stay). */
  setSources(sources: readonly LightSource[]): void;
  /** Once a frame: night factor, the point the nearest lights gather round, the clock (seconds; default performance.now). */
  update(focus: Vec3Like, night: number, timeSeconds?: number): void;
  dispose(): void;
}

interface Source {
  kind: string;
  px: number;
  py: number;
  pz: number;
  color: THREE.Color;
  power: number;
  range: number;
  shadow: boolean;
  phase: number;
  level: LightLevel;
}

const starfallPhase = (x: number, z: number) => ((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 6.283);

const GLOW_VERTEX = /* glsl */ `
attribute float size;
attribute vec3 color;
varying vec3 vCol;
uniform float uScale;
void main() {
  vCol = color;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  // World-unit size: projectionMatrix[1][1] is cot(fov/2) (perspective) or 1/halfHeight (ortho).
  gl_PointSize = size * projectionMatrix[1][1] * uScale / gl_Position.w;
}`;

const GLOW_FRAGMENT = /* glsl */ `
varying vec3 vCol;
uniform sampler2D uMap;
void main() {
  float a = texture2D(uMap, gl_PointCoord).a;
  gl_FragColor = vec4(vCol * a, 1.0);
}`;

export function createLightRig(opts: LightRigOptions): LightRig {
  const range = opts.range ?? 5;
  const decay = opts.decay ?? 2;
  const poolGain = opts.poolGain ?? 0.13;
  const glowGain = opts.glowGain ?? 0.55;
  const lightGain = opts.lightGain ?? 0.26;
  const shadowReach = opts.shadowReach ?? 14;
  const resort2 = (opts.resortDistance ?? 1) ** 2;
  const levels = { ...DEFAULT_LEVELS, ...opts.levels };
  const ownTexture = !opts.texture;
  const texture = opts.texture ?? radialTexture();

  const group = new THREE.Group();
  group.name = "map-engine light rig";
  opts.scene.add(group);

  // --- glows: one Points ---
  const glowMat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 1 }, uMap: { value: texture } },
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const glows = new THREE.Points(new THREE.BufferGeometry(), glowMat);
  glows.frustumCulled = false;
  glows.renderOrder = 3;
  const bufferSize = new THREE.Vector2();
  glows.onBeforeRender = (r) => {
    r.getDrawingBufferSize(bufferSize);
    glowMat.uniforms.uScale!.value = bufferSize.y * 0.5;
  };
  group.add(glows);

  // --- pools: flat additive discs ---
  const poolMat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  let pools = new THREE.InstancedMesh(poolGeo, poolMat, 1);

  // --- the fixed light pool ---
  const real = Array.from({ length: opts.realLights ?? 6 }, () => {
    const l = new THREE.PointLight(0xffffff, 0, range, decay);
    l.castShadow = false;
    group.add(l);
    return l;
  });
  const mapSize = opts.shadowMapSize ?? 512;
  // Always flagged (toggling castShadow recompiles every material); their maps only re-render while it's dark.
  const shadowed = Array.from({ length: opts.shadowLights ?? 0 }, () => {
    const l = new THREE.PointLight(0xffffff, 0, range, decay);
    l.castShadow = true;
    l.shadow.mapSize.set(mapSize, mapSize);
    l.shadow.camera.near = 0.05;
    l.shadow.camera.far = range;
    l.shadow.bias = -0.004;
    l.shadow.normalBias = 0.02;
    l.shadow.radius = 3;
    group.add(l);
    return l;
  });
  const lights = [...real, ...shadowed];

  let sources: Source[] = [];
  let N = 0;
  let capacity = 0;
  let gCol = new Float32Array(0);
  let colAttr = new THREE.BufferAttribute(gCol, 3);
  let order = new Uint32Array(0);
  let dist2 = new Float64Array(0);
  let used = new Uint8Array(0);
  const counts: Record<string, number> = {};
  const lastFocus = new THREE.Vector3(Infinity, 0, 0);
  const tmp = new THREE.Color();
  const m4 = new THREE.Matrix4();
  const q0 = new THREE.Quaternion();
  const v3 = new THREE.Vector3();
  const s3 = new THREE.Vector3();
  const byDistance = (a: number, b: number) => dist2[a]! - dist2[b]! || a - b;

  const grow = (n: number) => {
    capacity = Math.max(1, n);
    const old = pools;
    pools = new THREE.InstancedMesh(poolGeo, poolMat, capacity);
    pools.frustumCulled = false;
    pools.renderOrder = 2;
    old.removeFromParent();
    old.dispose();
    group.add(pools);
    order = new Uint32Array(capacity);
    dist2 = new Float64Array(capacity);
    used = new Uint8Array(capacity);
  };

  const setSources = (list: readonly LightSource[]) => {
    N = list.length;
    if (N > capacity || !pools.parent) grow(N);
    for (const k of Object.keys(counts)) delete counts[k];
    sources = list.map((s) => {
      const kind = s.kind ?? "flame";
      counts[kind] = (counts[kind] ?? 0) + 1;
      return {
        kind,
        px: s.pos.x,
        py: s.pos.y,
        pz: s.pos.z,
        color: new THREE.Color(s.color),
        power: s.intensity ?? 3,
        range: s.range ?? range,
        shadow: s.shadow ?? (kind !== "crystal" && kind !== "eye"),
        phase: s.phase ?? starfallPhase(s.pos.x, s.pos.z),
        level: levels[kind] ?? levels.flame!,
      };
    });
    // Glows: fresh buffers sized to the list.
    const gPos = new Float32Array(N * 3);
    const gSize = new Float32Array(N);
    gCol = new Float32Array(N * 3);
    list.forEach((s, i) => {
      gPos[i * 3] = s.pos.x;
      gPos[i * 3 + 1] = s.pos.y;
      gPos[i * 3 + 2] = s.pos.z;
      gSize[i] = s.glow ?? s.radius * 0.42;
    });
    const old = glows.geometry;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(gPos, 3));
    colAttr = new THREE.BufferAttribute(gCol, 3);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("color", colAttr);
    geo.setAttribute("size", new THREE.BufferAttribute(gSize, 1));
    glows.geometry = geo;
    old.dispose();
    // Pools.
    list.forEach((s, i) => {
      const g = s.ground ?? { x: s.pos.x, y: opts.groundAt ? opts.groundAt(s.pos.x, s.pos.z) + 0.03 : s.pos.y, z: s.pos.z };
      m4.compose(v3.set(g.x, g.y, g.z), q0, s3.set(s.radius * 2, 1, s.radius * 2));
      pools.setMatrixAt(i, m4);
      pools.setColorAt(i, tmp.setRGB(0, 0, 0));
    });
    pools.count = N;
    pools.instanceMatrix.needsUpdate = true;
    if (pools.instanceColor) pools.instanceColor.needsUpdate = true;
    for (let i = 0; i < N; i++) order[i] = i;
    lastFocus.set(Infinity, 0, 0);
  };

  const update = (focus: Vec3Like, night: number, time: number = (globalThis.performance?.now() ?? 0) / 1000) => {
    const n = night;
    for (let i = 0; i < N; i++) {
      const s = sources[i]!;
      const l = s.level(n, time, s.phase);
      tmp.copy(s.color).multiplyScalar(l * glowGain);
      gCol[i * 3] = tmp.r;
      gCol[i * 3 + 1] = tmp.g;
      gCol[i * 3 + 2] = tmp.b;
      pools.setColorAt(i, tmp.copy(s.color).multiplyScalar(l * poolGain));
    }
    colAttr.needsUpdate = true;
    if (pools.instanceColor) pools.instanceColor.needsUpdate = true;

    // Nearest first, re-sorted when the focus moves (ties by index: the same answer on every client).
    const fdx = focus.x - lastFocus.x, fdy = focus.y - lastFocus.y, fdz = focus.z - lastFocus.z;
    if (!(fdx * fdx + fdy * fdy + fdz * fdz <= resort2)) {
      lastFocus.set(focus.x, focus.y, focus.z);
      for (let i = 0; i < N; i++) {
        const s = sources[i]!;
        const dx = s.px - focus.x, dy = s.py - focus.y, dz = s.pz - focus.z;
        dist2[i] = dx * dx + dy * dy + dz * dz;
      }
      order.subarray(0, N).sort(byDistance);
    }

    // The nearest flames take the shadow-casting lights; everything else shares the plain pool.
    let sk = 0;
    for (let o = 0; o < N && sk < shadowed.length; o++) {
      const i = order[o]!;
      const s = sources[i]!;
      const dx = s.px - focus.x, dy = s.py - focus.y, dz = s.pz - focus.z;
      if (!s.shadow || dx * dx + dy * dy + dz * dz > shadowReach * shadowReach) continue;
      const l = shadowed[sk++]!;
      used[i] = 1;
      l.position.set(s.px, s.py, s.pz);
      l.color.copy(s.color);
      l.distance = s.range;
      l.intensity = s.power * lightGain * s.level(n, time, s.phase);
      l.shadow.autoUpdate = n > 0.05;
      if (n > 0.05) l.shadow.needsUpdate = true;
    }
    for (let k = sk; k < shadowed.length; k++) {
      shadowed[k]!.intensity = 0;
      shadowed[k]!.shadow.autoUpdate = false;
    }
    let o = 0;
    for (let k = 0; k < real.length; k++) {
      while (o < N && used[order[o]!]) o++;
      const l = real[k]!;
      if (o >= N) {
        l.intensity = 0;
        continue;
      }
      const s = sources[order[o++]!]!;
      l.position.set(s.px, s.py, s.pz);
      l.color.copy(s.color);
      l.distance = s.range;
      l.intensity = s.power * lightGain * s.level(n, time, s.phase);
    }
    for (let k = 0; k < N; k++) used[k] = 0;
  };

  setSources(opts.sources);

  return {
    group,
    lights,
    glows,
    get pools() {
      return pools;
    },
    counts,
    setSources,
    update,
    dispose() {
      group.removeFromParent();
      glows.geometry.dispose();
      glowMat.dispose();
      pools.dispose();
      poolGeo.dispose();
      poolMat.dispose();
      for (const l of lights) l.dispose();
      if (ownTexture) texture.dispose();
    },
  };
}
