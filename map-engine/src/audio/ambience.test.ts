// fixtures/starfall-motes-seed-*.json › ambience: Starfall's own src/v2/ambience.ts walked along a focus path over a
// synthetic world, with a fake sound bank recording each bed's set(gain) (fixtures/dump-starfall-motes.mts). The
// same world is rebuilt here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STARFALL_BEDS, ambienceTargets, createAmbienceMix, surveyLand, type AmbienceWorld } from "./index.js";

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/starfall-motes-seed-1.json", import.meta.url), "utf8"));

const world: AmbienceWorld = {
  terrainAt: (x, y) => {
    if (x < -30 || x > 30) return undefined;
    if ((x - 4) ** 2 + (y + 2) ** 2 < 30) return "water";
    if (x + y > 6) return "forest";
    return (x * 7 + y * 3) % 5 === 0 ? "stone" : "grass";
  },
  heightAt: (x, y) => Math.sin(x * 0.21) * 1.5 + Math.cos(y * 0.17) + (x > 10 ? 2 : 0),
  villageAt: (x, y) => Math.max(0, 1 - Math.hypot(x + 8, y - 3) / 6),
};

test("targets match what Starfall's ambience asked each bed for, step by step", () => {
  const mix = createAmbienceMix(world);
  for (const s of fixture.ambience.steps) {
    mix.update(s.dt, s.x, s.z, s.night, s.camDist);
    for (const id of Object.keys(STARFALL_BEDS)) {
      const sets = s.sets[`amb_${id}`];
      assert.equal(sets.length, 1);
      assert.equal(mix.targets[id], sets[0][0], `${id} at (${s.x}, ${s.z})`);
      assert.equal(sets[0][1], 2.4);
      assert.equal(+mix.targets[id]!.toFixed(3), s.levels[id]);
    }
  }
});

test("levels ease toward targets (time constant `ease`), and jump with ease 0", () => {
  const mix = createAmbienceMix(world);
  mix.update(0.1, 12, 12, 0, 10); // deep in the forest, by day
  const want = mix.targets.forest_day!;
  assert.ok(want > 0.5);
  assert.ok(Math.abs(mix.levels.forest_day! - want * (1 - Math.exp(-0.1 / 0.8))) < 1e-12);
  for (let i = 0; i < 100; i++) mix.update(0.1, 12, 12, 0, 10);
  assert.ok(Math.abs(mix.levels.forest_day! - want) < 1e-4);
  const snap = createAmbienceMix(world, { ease: 0 });
  snap.update(0.016, 12, 12, 1, 10);
  assert.equal(snap.levels.forest_night, snap.targets.forest_night);
  assert.equal(snap.levels.forest_day, 0);
});

test("surveys every surveyEvery seconds; off the world keeps the last land", () => {
  const mix = createAmbienceMix(world);
  mix.update(0.1, 12, 12, 0);
  const forest = mix.land.forest;
  assert.ok(forest > 0.9);
  mix.update(0.3, -20, -20, 0); // not yet time to look again
  assert.equal(mix.land.forest, forest);
  mix.update(0.3, -20, -20, 0);
  assert.equal(mix.land.forest, 0);
  mix.update(0.6, 100, 0, 0); // outside: unchanged
  assert.equal(mix.land.forest, 0);
  assert.ok(mix.land.open > 0.9);
});

test("own beds and classes: Tome-style biome names, renamed beds", () => {
  const tome: AmbienceWorld = {
    terrainAt: (x) => (x < 0 ? "taiga" : "lake"),
    heightAt: () => 0,
    villageAt: () => 0,
  };
  const classify = (k: string) => (k === "taiga" || k === "jungle" ? "forest" : k === "lake" || k === "ocean" ? "water" : "open") as "forest" | "water" | "open";
  const land = surveyLand(tome, -50, 0, { classify })!;
  assert.equal(land.forest, 1);
  const beds = { birds: STARFALL_BEDS.forest_day!, crickets: STARFALL_BEDS.forest_night!, shore: STARFALL_BEDS.water! };
  const t = ambienceTargets(land, 1, 0, beds);
  assert.deepEqual(Object.keys(t), ["birds", "crickets", "shore"]);
  assert.equal(t.birds, 0);
  assert.equal(t.crickets, 0.9);
  const mix = createAmbienceMix(tome, { classify, beds, ease: 0 });
  mix.update(0.1, 50, 0, 0.5, 0);
  assert.equal(mix.levels.shore, 0.85);
  assert.equal(surveyLand({ ...tome, terrainAt: () => undefined }, 0, 0), null);
});

test("pulled far back the mix leans to wind and night", () => {
  const land = { forest: 0.5, water: 0.4, open: 0.1, high: 0.3, village: 0.8 };
  const near = ambienceTargets(land, 0, 0);
  const far = ambienceTargets(land, 0, 200);
  assert.ok(far.wind! > near.wind!);
  assert.equal(far.village, 0);
  assert.ok(far.water! < near.water!);
});
