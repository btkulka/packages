// Dumps what Starfall's motes and ambience actually do, for map-engine's flow / motes / audio parity tests:
// valueNoise3 samples (src/world/noise.ts); Starfall's own Stillfall class (src/render/Stillfall.ts) run for a few
// frames of each weather over a fake Phaser scene (phaser itself is stubbed by a loader hook: only BlendModes is read),
// its private fieldAngle read back from the motes; and src/v2/ambience.ts over a synthetic world with a fake sound
// bank that records each bed's set(gain).
// Run like the others, with Starfall's tsx from a temp dir: `tsx dump-starfall-motes.mts <seed> <out.json>`.
import { register } from "node:module";

const [seedArg, outPath] = process.argv.slice(2);
const seed = Number(seedArg);
const S = "file:///D:/source/starfall/src";

const stub = "data:text/javascript," + encodeURIComponent("export default { BlendModes: { ADD: 1, NORMAL: 0 } };");
const loader = `export async function resolve(s, c, next) { if (s === "phaser") return { url: ${JSON.stringify(stub)}, shortCircuit: true }; return next(s, c); }`;
register("data:text/javascript," + encodeURIComponent(loader));

const noise = await import(`${S}/world/noise.ts`);
const { Stillfall } = await import(`${S}/render/Stillfall.ts`);
const { createAmbience } = await import(`${S}/v2/ambience.ts`);
const fs = await import("node:fs");

const out: any = { seed };

// --- valueNoise3 ---
out.noise3 = [] as number[][];
for (const [x, y, z, s, cell] of [
  [0, 0, 0, 1, 24], [13.7, -4.2, 0.9, 1, 24], [-250.5, 88.25, 17.3, 1, 24], [1000.1, 2000.2, 3.3, 9174, 24],
  [5, 5, 5, 4242, 7], [-0.001, 0.001, -3.5, 711022, 24], [77.7, 66.6, 55.5, seed, 24], [300, -300, 120.06, seed + 9173, 24],
]) out.noise3.push([x, y, z, s, cell, noise.valueNoise3(x, y, z, s, cell)]);

// --- Stillfall over a fake scene ---
const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
const chain: any = new Proxy({}, { get: () => () => chain });
const fakeScene = (w: number, h: number) => ({
  scene: { key: "dump" },
  cameras: { main: { width: w, height: h, worldView: { x: 0, y: 0, width: w, height: h } } },
  textures: { exists: () => false, remove() {}, createCanvas: () => ({ getContext: () => ctx, refresh() {} }) },
  add: { image: () => chain },
  scale: { on() {}, off() {} },
});
// The first 48 motes of each weather (all of them are simulated: rebirths share one rng, so these depend on the rest).
const snap = (m: any) => [m.x, m.y, m.vx, m.vy, m.size, m.maxLife, m.life, m.phase, m.twinkleRate, m.colorT];
out.weathers = {};
const DT = [16, 16.7, 33, 8, 100, 16, 250, 16.6, 16.6, 40];
for (const weather of ["fireflies", "snow", "embers"]) {
  const sf: any = new Stillfall(fakeScene(960, 540) as any, { weather, seed, pixel: 3 });
  const frames: any[] = [{ dtMs: 0, motes: sf.motes.slice(0, 48).map(snap) }];
  for (let f = 0; f < 120; f++) {
    const dtMs = DT[f % DT.length]!;
    sf.update(dtMs, 0);
    if (f % 30 === 29) frames.push({ frame: f, motes: sf.motes.slice(0, 48).map(snap), brightness: sf.motes.slice(0, 48).map((m: any) => m.brightness(sf.cfg)) });
  }
  out.weathers[weather] = { bw: sf.bw, bh: sf.bh, preset: sf.cfg, simTime: sf.simTime, dts: DT, frames };
}

// --- ambience ---
{
  const terrainAt = (x: number, y: number) => {
    if (x < -30 || x > 30) return undefined; // outside the world
    if ((x - 4) ** 2 + (y + 2) ** 2 < 30) return "water";
    if (x + y > 6) return "forest";
    return (x * 7 + y * 3) % 5 === 0 ? "stone" : "grass";
  };
  const heightAt = (x: number, y: number) => Math.sin(x * 0.21) * 1.5 + Math.cos(y * 0.17) + (x > 10 ? 2 : 0);
  const villageAt = (x: number, y: number) => Math.max(0, 1 - Math.hypot(x + 8, y - 3) / 6);
  const sets: Record<string, Array<[number, number]>> = {};
  const bank = {
    loop(id: string) {
      sets[id] = [];
      return { set(g: number, s: number) { sets[id]!.push([g, s]); }, gain: 0, stop() {} };
    },
  };
  const amb = createAmbience(bank as any, { terrainAt, heightAt, villageAt });
  const steps: any[] = [];
  const path: Array<[number, number, number, number, number]> = [
    // dt, focus x, focus z, night, camDist
    [0.1, 0, 0, 0, 10], [0.2, 0.4, 0.2, 0, 10], [0.3, 6, 6, 0.2, 18], [0.5, 6.4, 6.6, 0.6, 25], [0.6, 4, -2, 1, 30],
    [0.25, -8, 3, 0, 12], [0.3, -8.2, 3.1, 0.1, 12], [0.7, 14, 2, 0.5, 70], [0.5, 29, 0, 0.9, 40], [0.5, 50, 0, 0.3, 15],
    [0.5, -27.6, -11.4, 0, 21], [0.55, 2.5, 9.5, 0.75, 60],
  ];
  for (const [dt, x, z, night, camDist] of path) {
    for (const k of Object.keys(sets)) sets[k] = [];
    amb.update(dt, { x, y: 0, z } as any, night, camDist);
    steps.push({ dt, x, z, night, camDist, levels: { ...amb.levels }, sets: JSON.parse(JSON.stringify(sets)) });
  }
  out.ambience = { steps };
}

fs.writeFileSync(outPath, JSON.stringify(out));
console.log("wrote", outPath);
