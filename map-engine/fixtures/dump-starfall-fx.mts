// Dumps what Starfall's fx actually does, for map-engine's fx parity tests: windPhase samples (src/world/wind.ts),
// the shaders its swayMaterial / swayDepth / capCharacterLight produce from three's ShaderLib (src/v2/fx.ts,
// src/v2/charLight.ts), a few frames of chimney smoke (src/v2/smoke.ts) and of the light rig (src/v2/lighting.ts,
// over propsForRegion's lanterns and crystals and the idol's eye). DOM bits (canvas textures, location) are stubbed.
// Run like the others, with Starfall's tsx from a temp dir: `tsx dump-starfall-fx.mts <seed> <out.json>`.
const [seedArg, outPath] = process.argv.slice(2);
const S = "file:///D:/source/starfall/src";
const T = "file:///D:/source/starfall/node_modules/three/build/three.module.js";

// --- DOM stubs (the canvases are only drawn into; their pixels aren't dumped) ---
const ctx = new Proxy({}, { get: (_t, k) => (k === "createRadialGradient" ? () => ({ addColorStop() {} }) : () => {}), set: () => true });
(globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
(globalThis as any).location = { search: "" };

const THREE = await import(T);
const ws = await import(`${S}/world/worldSeed.ts`);
ws.setWorldSeed(Number(seedArg));
const wind = await import(`${S}/world/wind.ts`);
const fx = await import(`${S}/v2/fx.ts`);
const cl = await import(`${S}/v2/charLight.ts`);
const smoke = await import(`${S}/v2/smoke.ts`);
const lighting = await import(`${S}/v2/lighting.ts`);
const fs = await import("node:fs");

const out: any = { seed: Number(seedArg) };

// --- wind ---
out.wind = { WIND: wind.WIND, phase: [] as number[][] };
for (const [x, y, t, j] of [[0, 0, 0, 0], [3, -2, 1.7, 0.42], [-11.5, 7.25, 13.1, 0.9], [40, 40, 100.3, 0.13], [-3, -9, 0.05, 1]]) {
  out.wind.phase.push([x, y, t, j, wind.windPhase(x, y, t, j)]);
}

// --- shader patches ---
const fake = (lib: string) => ({ vertexShader: THREE.ShaderLib[lib].vertexShader, fragmentShader: THREE.ShaderLib[lib].fragmentShader, uniforms: {} as Record<string, any> });
const patched = (mat: any, lib: string) => {
  const sh = fake(lib);
  mat.onBeforeCompile(sh, null);
  return { vertexShader: sh.vertexShader, fragmentShader: sh.fragmentShader, uniforms: Object.keys(sh.uniforms), key: mat.customProgramCacheKey() };
};
out.sway = {
  toon: patched((() => { const m = new THREE.MeshToonMaterial(); fx.swayMaterial(m, 0.12, [0.2, 0.8]); return m; })(), "toon"),
  depth: patched(fx.swayDepth(0.12, [0.2, 0.8]), "depth"),
};
out.charLight = patched((() => { const m = new THREE.MeshToonMaterial(); cl.capCharacterLight(m); return m; })(), "toon");

// --- smoke ---
{
  const scene = new THREE.Scene();
  const chimneys = [new THREE.Vector3(1.5, 2.2, -3.5), new THREE.Vector3(-6.25, 1.8, 4), new THREE.Vector3(12, 3.1, 9.5)];
  const sm = smoke.placeSmoke(scene, chimneys)!;
  const mesh = sm.mesh as any;
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(10, 14, 12);
  camera.lookAt(0, 0, 0);
  const fade = mesh.geometry.getAttribute("aFade");
  const frames: any[] = [];
  for (const [dt, night] of [[0.016, 0], [0.5, 0.3], [1.3, 1], [2.71, 0.6], [0.033, 0]]) {
    sm.update(dt, camera, night);
    frames.push({ dt, night, matrix: Array.from(mesh.instanceMatrix.array), color: Array.from(mesh.instanceColor.array), fade: Array.from(fade.array) });
  }
  out.smoke = { chimneys: chimneys.map((c: any) => [c.x, c.y, c.z]), camera: camera.quaternion.toArray(), count: mesh.count, frames };
}

// --- light rig ---
{
  const scene = new THREE.Scene();
  const heightAt = (x: number, y: number) => Math.sin(x * 0.3) * 0.4 + Math.cos(y * 0.2) * 0.3;
  // The glow buffer is Float32; catch the full-precision positions on their way in (gPos.set([x, y, z], i * 3)),
  // since the flicker phase hashes them.
  const exact: number[][] = [];
  const set = Float32Array.prototype.set;
  Float32Array.prototype.set = function (this: Float32Array, a: any, o?: number) {
    if (Array.isArray(a) && a.length === 3) exact.push([...a]);
    return set.call(this, a, o);
  } as any;
  const rig = lighting.buildLights({ scene, cottages: [], radius: 40, heightAt, idolGround: 0.5, idolScale: 1.2 });
  Float32Array.prototype.set = set;
  const points = scene.children.find((o: any) => o.isPoints) as any;
  const pools = scene.children.filter((o: any) => o.isInstancedMesh)[1] as any;
  const lights = scene.children.filter((o: any) => o.isPointLight) as any[];
  const N = points.geometry.getAttribute("position").count;
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const sources = [];
  for (let i = 0; i < N; i++) {
    pools.getMatrixAt(i, m);
    m.decompose(p, q, s);
    sources.push({
      pos: exact[i],
      glow: points.geometry.getAttribute("size").array[i],
      ground: [p.x, p.y, p.z],
      pool: s.x / 2,
    });
  }
  const frames: any[] = [];
  for (const [n, fxz, t] of [[0, [0, 0, 0], 0], [1, [3, 0, -2], 1.3], [0.6, [10, 0, 5], 7.7], [1, [10.5, 0, 5.2], 8.1], [0.3, [-12, 0.5, 9], 20]] as const) {
    rig.update(n, new THREE.Vector3(...fxz), t);
    frames.push({
      night: n, focus: fxz, time: t,
      lights: lights.map((l) => ({ pos: l.position.toArray(), color: l.color.toArray(), intensity: l.intensity, castShadow: l.castShadow, autoUpdate: l.shadow.autoUpdate })),
      glow: Array.from(points.geometry.getAttribute("color").array),
      pool: Array.from(pools.instanceColor.array),
    });
  }
  if (exact.length !== N) throw new Error(`caught ${exact.length} positions for ${N} sources`);
  out.lights = { counts: rig.counts, sources, frames };
}

fs.writeFileSync(outPath, JSON.stringify(out));
console.log("wrote", outPath, "smoke", out.smoke.count, "lights", out.lights.sources.length, out.lights.counts);
