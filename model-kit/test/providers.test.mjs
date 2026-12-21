import test from "node:test";
import assert from "node:assert/strict";
import { astra, meshy } from "../dist/index.js";
import { validateScene } from "../dist/scene.js";

test("quoting either provider never loads credentials or generates anything", async () => {
  const m = meshy(() => { throw new Error("unexpected credential read"); });
  assert.match(m.estimate({ prompt: "toy" }), /Meshy credits/);
  assert.match(m.estimate({ image: {} }), /Meshy credits/);
  assert.match(astra().estimate({}), /ChatGPT/);
  await assert.rejects(meshy(() => undefined).generate({ prompt: "test" }), /Meshy key/);
  await assert.rejects(astra().generate({}), /Describe/);
});
test("bounded scene input, finite geometry and valid materials", () => {
  const part = { name: "top", shape: "box", center: [0,0,1], rotation: [0,0,0], size: [2,2,2], color: "#dd0022", bevel: .1, metallic: 0, roughness: .4 };
  const read = change => validateScene(JSON.stringify({parts:[{...part,...change}]}));
  assert.deepEqual(read({}).parts[0], part);
  for (const bad of [{ size:[1,-1,2] }, { shape:"python" }, { color:"url" }, { center:[0,0,null] }, { bevel: 1 }])
    assert.throws(() => read(bad));
  assert.throws(() => validateScene('{"parts":[]}'));
});
