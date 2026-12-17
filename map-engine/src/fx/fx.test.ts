// fx in node, no WebGL: shader patches are run on fake shaders built from three's ShaderLib; the light rig and smoke
// are driven frame by frame and compared with what Starfall's own v2 code did (fixtures/starfall-fx-seed-1.json, made
// by fixtures/dump-starfall-fx.mts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { capDirectLight, chainPatch, createFx, createLightRig, createSmoke, swayDepth, swayMaterial, type LightSource } from "./index.js";

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/starfall-fx-seed-1.json", import.meta.url), "utf8"));

type Fake = THREE.WebGLProgramParametersWithUniforms;
const fake = (lib: string): Fake =>
  ({ vertexShader: THREE.ShaderLib[lib]!.vertexShader, fragmentShader: THREE.ShaderLib[lib]!.fragmentShader, uniforms: {} }) as unknown as Fake;
const compile = (m: THREE.Material, lib: string) => {
  const sh = fake(lib);
  m.onBeforeCompile(sh, null as unknown as THREE.WebGLRenderer);
  return sh;
};
const count = (s: string, needle: string) => s.split(needle).length - 1;
const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps: number, what: string) => {
  assert.equal(a.length, b.length, `${what}: length`);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i]! - b[i]!) <= eps, `${what}[${i}]: ${a[i]} vs ${b[i]}`);
};

const MATERIALS: Array<[string, () => THREE.Material]> = [
  ["toon", () => new THREE.MeshToonMaterial()],
  ["standard", () => new THREE.MeshStandardMaterial()],
  ["lambert", () => new THREE.MeshLambertMaterial()],
  ["phong", () => new THREE.MeshPhongMaterial()],
  ["basic", () => new THREE.MeshBasicMaterial()],
];

test("sway: the same shader and program key as Starfall's swayMaterial / swayDepth", () => {
  const toon = new THREE.MeshToonMaterial();
  swayMaterial(toon, 0.12, [0.2, 0.8]);
  const sh = compile(toon, "toon");
  assert.equal(sh.vertexShader, fixture.sway.toon.vertexShader);
  assert.equal(sh.fragmentShader, fixture.sway.toon.fragmentShader);
  assert.deepEqual(Object.keys(sh.uniforms), fixture.sway.toon.uniforms);
  assert.equal(toon.customProgramCacheKey(), fixture.sway.toon.key);
  const depth = swayDepth(0.12, [0.2, 0.8]);
  const dsh = compile(depth, "depth");
  assert.equal(dsh.vertexShader, fixture.sway.depth.vertexShader);
  assert.equal(depth.customProgramCacheKey(), fixture.sway.depth.key);
  assert.equal(depth.depthPacking, THREE.RGBADepthPacking);
});

for (const [lib, make] of MATERIALS) {
  test(`sway on ${lib}: injected exactly once, after an existing patch that still runs`, () => {
    const m = make();
    // An app's own patch first, Tome-style (its cloud shade / prop patterns): replaces the chunk but keeps it.
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uCloudTime = { value: 0 };
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\n// tome-head");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uCloudTime;");
    };
    m.customProgramCacheKey = () => "tome-1";
    const fx = createFx();
    const h = swayMaterial(m, 0.3, undefined, fx);
    assert.equal(swayMaterial(m, 0.5, [0.1, 0.7], fx), h, "a second call returns the same handle");
    assert.equal(h.strength.value, 0.5);
    const sh = compile(m, lib);
    assert.equal(count(sh.vertexShader, "// tome-head"), 1, "the existing patch ran");
    assert.equal(count(sh.fragmentShader, "uniform float uCloudTime;"), 1);
    assert.equal(count(sh.vertexShader, "uniform float uFxSway;"), 1);
    assert.equal(count(sh.vertexShader, "transformed += fxDir"), 1);
    assert.ok(sh.vertexShader.indexOf("transformed += fxDir") > sh.vertexShader.indexOf("#include <begin_vertex>"));
    assert.equal(sh.uniforms.uFxTime, fx.uniforms.uFxTime, "shared clock uniform");
    assert.equal(sh.uniforms.uFxSway, h.strength);
    assert.ok(sh.uniforms.uCloudTime);
    assert.equal(m.customProgramCacheKey(), "tome-1|fx-sway");
    // Compiling again (a recompile) still injects once.
    assert.equal(count(compile(m, lib).vertexShader, "uniform float uFxSway;"), 1);
    // The clock moves in place.
    const u = fx.uniforms.uFxTime;
    fx.update(0.5);
    fx.setTime(3);
    assert.equal(fx.uniforms.uFxTime, u);
    assert.equal(u.value, 3);
    // Undo puts the app's own patch and key back.
    h.undo();
    assert.equal(m.customProgramCacheKey(), "tome-1");
    const back = compile(m, lib);
    assert.equal(count(back.vertexShader, "uFxSway"), 0);
    assert.equal(count(back.vertexShader, "// tome-head"), 1);
  });
}

test("chainPatch: a later patch keeps an earlier one; patched and plain materials never share a key", () => {
  const plain = new THREE.MeshLambertMaterial();
  const m = new THREE.MeshLambertMaterial();
  swayMaterial(m, 0.2);
  chainPatch(m, "later", (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\n// later");
  });
  const sh = compile(m, "lambert");
  assert.equal(count(sh.vertexShader, "uniform float uFxSway;"), 1);
  assert.equal(count(sh.fragmentShader, "// later"), 1);
  assert.notEqual(m.customProgramCacheKey(), plain.customProgramCacheKey());
  assert.ok(m.customProgramCacheKey().endsWith("|fx-sway|later"));
});

test("capDirectLight: Starfall's character light cap, once", () => {
  const m = new THREE.MeshToonMaterial();
  capDirectLight(m);
  capDirectLight(m);
  const sh = compile(m, "toon");
  assert.equal(sh.fragmentShader, fixture.charLight.fragmentShader);
  assert.equal(count(sh.fragmentShader, "reflectedLight.directDiffuse / (1.0 +"), 1);
});

// --- light rig ---

const WARM = new THREE.Color(1.0, 0.72, 0.38);
const CRYSTAL = new THREE.Color(0.38, 0.7, 1.0);
const EYE = new THREE.Color(0.35, 0.95, 1.0);
/** Starfall's sources back from the dump: the eye last, lanterns by their warm glow, crystals the rest. */
function starfallSources(): LightSource[] {
  const lit = fixture.lights.frames[1].glow as number[];
  const n = fixture.lights.sources.length;
  return fixture.lights.sources.map((s: { pos: number[]; glow: number; ground: number[]; pool: number }, i: number) => {
    const kind = i === n - 1 ? "eye" : lit[i * 3]! > lit[i * 3 + 2]! ? "lantern" : "crystal";
    return {
      pos: new THREE.Vector3(...s.pos),
      ground: new THREE.Vector3(...s.ground),
      glow: s.glow,
      radius: s.pool,
      kind,
      color: kind === "eye" ? EYE : kind === "lantern" ? WARM : CRYSTAL,
      intensity: kind === "eye" ? 1.5 : kind === "lantern" ? 5 : 2.5,
    };
  });
}

test("light rig: the same lights, glows and pools as Starfall's buildLights, frame by frame", () => {
  const scene = new THREE.Scene();
  const sources = starfallSources();
  const rig = createLightRig({ scene, sources, realLights: 6, shadowLights: 2 });
  const kinds = { lantern: 0, crystal: 0, eye: 0, ...rig.counts };
  assert.deepEqual(kinds, { lantern: fixture.lights.counts.lantern, crystal: fixture.lights.counts.crystal, eye: fixture.lights.counts.eye });
  assert.equal(rig.lights.length, 8);
  for (const f of fixture.lights.frames) {
    rig.update(new THREE.Vector3(...f.focus), f.night, f.time);
    f.lights.forEach((want: { pos: number[]; color: number[]; intensity: number; castShadow: boolean; autoUpdate: boolean }, k: number) => {
      const l = rig.lights[k]!;
      assert.equal(l.castShadow, want.castShadow);
      assert.ok(Math.abs(l.intensity - want.intensity) < 1e-9, `frame t=${f.time} light ${k}: ${l.intensity} vs ${want.intensity}`);
      if (want.intensity > 0) {
        near(l.position.toArray(), want.pos, 1e-9, `light ${k} pos`);
        near(l.color.toArray(), want.color, 1e-9, `light ${k} colour`);
      }
      if (want.castShadow) assert.equal(l.shadow.autoUpdate, want.autoUpdate);
    });
    near(rig.glows.geometry.getAttribute("color").array, f.glow, 1e-6, `glow t=${f.time}`);
    near(rig.pools.instanceColor!.array, f.pool, 1e-6, `pool t=${f.time}`);
  }
  // Pools lie where Starfall's did.
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  fixture.lights.sources.forEach((src: { ground: number[]; pool: number }, i: number) => {
    rig.pools.getMatrixAt(i, m);
    m.decompose(p, q, s);
    near([p.x, p.y, p.z, s.x / 2], [...src.ground, src.pool], 1e-5, `pool ${i}`);
  });
  rig.dispose();
  assert.equal(scene.children.length, 0);
});

test("light rig: real lights go to the nearest sources, deterministically, and the light count never changes", () => {
  const scene = new THREE.Scene();
  const at = (x: number, z: number, kind?: string): LightSource => ({ pos: { x, y: 1, z }, color: "#ffb860", radius: 1.5, kind });
  const sources = [at(10, 0), at(1, 0), at(5, 0), at(-2, 0), at(3, 3), at(-1, -1, "crystal"), at(1, 0)];
  const rig = createLightRig({ scene, sources, realLights: 3 });
  const lightsBefore = [...rig.lights];
  const pointLights = () => {
    let n = 0;
    scene.traverse((o) => {
      if ((o as THREE.PointLight).isPointLight) n++;
    });
    return n;
  };
  rig.update({ x: 0, y: 1, z: 0 }, 1, 0);
  const xs = rig.lights.map((l) => [l.position.x, l.position.z]);
  // Nearest (0, 0): (1, 0) twice at 1 (ties by index), then (-1, -1) at √2.
  assert.deepEqual(xs, [[1, 0], [1, 0], [-1, -1]]);
  // A second rig, built the same way, answers the same.
  const twin = createLightRig({ scene: new THREE.Scene(), sources, realLights: 3 });
  twin.update({ x: 0, y: 1, z: 0 }, 1, 0);
  assert.deepEqual(twin.lights.map((l) => [l.position.x, l.position.z]), xs);
  // Moving the focus reassigns; growing and shrinking the sources never adds or removes a light.
  rig.update({ x: 9, y: 1, z: 0 }, 1, 0);
  assert.deepEqual([rig.lights[0]!.position.x, rig.lights[1]!.position.x], [10, 5]);
  rig.setSources(Array.from({ length: 50 }, (_, i) => at(i, i)));
  rig.update({ x: 0, y: 1, z: 0 }, 1, 0);
  rig.setSources([at(4, 4)]);
  rig.update({ x: 0, y: 1, z: 0 }, 1, 0);
  assert.equal(pointLights(), 3);
  assert.deepEqual(rig.lights, lightsBefore);
  assert.equal(rig.lights[1]!.intensity, 0, "spare lights go dark");
  assert.equal(rig.pools.count, 1);
  // By day flames are dark; the crystal still glows faintly.
  rig.setSources(sources);
  rig.update({ x: 0, y: 1, z: 0 }, 0, 0);
  assert.equal(rig.lights[0]!.intensity, 0);
  assert.ok(rig.lights[2]!.intensity > 0);
  rig.dispose();
  twin.dispose();
});

// --- smoke ---

test("smoke: the same puffs as Starfall's placeSmoke, frame by frame", () => {
  const scene = new THREE.Scene();
  const chimneys = fixture.smoke.chimneys.map((c: number[]) => new THREE.Vector3(...c));
  const smoke = createSmoke(scene, chimneys, { texture: new THREE.DataTexture(new Uint8Array(4), 1, 1) })!;
  const camera = new THREE.PerspectiveCamera();
  camera.quaternion.fromArray(fixture.smoke.camera);
  assert.equal(smoke.mesh.count, fixture.smoke.count);
  const matrix = smoke.mesh.instanceMatrix.array;
  for (const f of fixture.smoke.frames) {
    smoke.update(f.dt, f.night, camera);
    near(smoke.mesh.instanceMatrix.array, f.matrix, 1e-5, `matrix dt=${f.dt}`);
    near(smoke.mesh.instanceColor!.array, f.color, 1e-6, `colour dt=${f.dt}`);
    near(smoke.mesh.geometry.getAttribute("aFade").array, f.fade, 1e-6, `fade dt=${f.dt}`);
  }
  // Same buffers every frame: the instance count and arrays never change.
  assert.equal(smoke.mesh.instanceMatrix.array, matrix);
  assert.equal(smoke.mesh.count, chimneys.length * 14);
  smoke.dispose();
  assert.equal(scene.children.length, 0);
});

test("smoke: works without a DOM, drifts with the given wind, darkens at night", () => {
  assert.equal((globalThis as { document?: unknown }).document, undefined);
  const scene = new THREE.Scene();
  const smoke = createSmoke(scene, [{ x: 0, y: 0, z: 0 }], { wind: { dirX: 0, dirY: 1 }, puffs: 8 })!;
  assert.ok((smoke.mesh.material as THREE.MeshBasicMaterial).map instanceof THREE.DataTexture);
  smoke.update(4, 0);
  const day = smoke.mesh.instanceColor!.array[0]!;
  const m = new THREE.Matrix4(), p = new THREE.Vector3();
  let sumX = 0, sumZ = 0;
  for (let i = 0; i < 8; i++) {
    smoke.mesh.getMatrixAt(i, m);
    p.setFromMatrixPosition(m);
    sumX += Math.abs(p.x);
    sumZ += p.z;
  }
  assert.ok(sumZ > sumX, "drifts along +z");
  smoke.update(0.1, 1);
  assert.ok(smoke.mesh.instanceColor!.array[0]! < day * 0.5);
  assert.equal(createSmoke(scene, []), null);
  smoke.dispose();
});
