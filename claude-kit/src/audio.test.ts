import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Vad } from "./audio.js";

const run = (v: Vad, level: number, frames: number) => {
  const out: string[] = [];
  for (let i = 0; i < frames; i++) {
    const r = v.push(level);
    if (r) out.push(r);
  }
  return out;
};

describe("Vad", () => {
  it("hears someone start once they've been loud a moment, and stop once they've been quiet a while", () => {
    const v = new Vad({ frameMs: 40, startMs: 120, endMs: 400 });
    assert.deepEqual(run(v, 0.001, 20), []);
    assert.deepEqual(run(v, 0.1, 2), []);
    assert.deepEqual(run(v, 0.1, 1), ["start"]);
    assert.deepEqual(run(v, 0.001, 9), []);
    assert.deepEqual(run(v, 0.001, 1), ["end"]);
  });

  it("takes over mid-speech with begin(), and ends when they stop", () => {
    const v = new Vad({ frameMs: 40, endMs: 400 });
    v.begin();
    assert.equal(v.speaking, true);
    assert.deepEqual(run(v, 0.1, 5), []);
    assert.deepEqual(run(v, 0.001, 10), ["end"]);
    assert.equal(v.speaking, false);
  });

  it("needs a louder voice when it's told to (talking over Claude)", () => {
    const v = new Vad({ frameMs: 40, minLevel: 0.03, startMs: 240 });
    assert.deepEqual(run(v, 0.02, 20), []);
    assert.deepEqual(run(v, 0.08, 6), ["start"]);
  });
});
