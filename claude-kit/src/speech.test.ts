import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { speakable, speechChunks } from "./speech.js";
import { downsample, joinFrames, rms, speechWav, Vad, wavBytes } from "./audio.js";

describe("speakable", () => {
  it("reads a reply's markdown as plain sentences", () => {
    const md = [
      "## Done",
      "",
      "I updated **two files** and ran the `npm test` suite:",
      "",
      "- `D:\\source\\packages\\claude-kit\\src\\host\\host.ts`",
      "- [the README](https://github.com/btkulka/packages)",
      "1. Build it",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
      "",
      "See https://example.com for more → done · thanks",
      "![The new chip](D:\\renders\\chip.png)",
      "---",
      "> quoted _words_ here",
    ].join("\n");
    assert.equal(
      speakable(md),
      [
        "Done.",
        "I updated two files and ran the npm test suite:",
        "host.ts.",
        "the README.",
        "Build it.",
        "The code is in the chat.",
        "There's a table in the chat.",
        "See a link for more to done, thanks The new chip",
        "quoted words here",
      ].join("\n"),
    );
  });

  it("says once that code is in the chat, for blocks one after another, and names a drawing", () => {
    assert.equal(speakable("```js\na\n```\n```js\nb\n```"), "The code is in the chat.");
    assert.equal(speakable("```svg\n<svg/>\n```"), "There's a drawing in the chat.");
    assert.equal(speakable("Long: `" + "x".repeat(50) + "`."), "Long: that code.");
  });
});

describe("speechChunks", () => {
  it("joins sentences up to the limit and splits a long one at its commas", () => {
    assert.deepEqual(speechChunks("One. Two! Three?", 10), ["One. Two!", "Three?"]);
    const long = "This goes on, and on, and on, and on, and then it stops.";
    const parts = speechChunks(long, 20);
    assert.ok(parts.every((p) => p.length <= 20), JSON.stringify(parts));
    assert.equal(parts.join(" "), long);
    assert.deepEqual(speechChunks("A line\nAnother line", 100), ["A line Another line"]);
    assert.deepEqual(speechChunks(""), []);
  });
});

describe("audio", () => {
  it("writes 16-bit mono WAV with its header", () => {
    const w = wavBytes(new Float32Array([0, 1, -1, 0.5]), 16000);
    const v = new DataView(w.buffer);
    assert.equal(new TextDecoder().decode(w.slice(0, 4)), "RIFF");
    assert.equal(new TextDecoder().decode(w.slice(8, 12)), "WAVE");
    assert.equal(v.getUint16(22, true), 1);
    assert.equal(v.getUint32(24, true), 16000);
    assert.equal(v.getUint32(40, true), 8);
    assert.deepEqual([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true), v.getInt16(50, true)], [0, 32767, -32768, 16383]);
  });

  it("takes 48 kHz down to 16 kHz by averaging, and joins frames", () => {
    const d = downsample(new Float32Array([1, 1, 1, 0, 0, 0, 0.3, 0.6, 0.9]), 48000);
    assert.deepEqual([...d].map((x) => Math.round(x * 100) / 100), [1, 0, 0.6]);
    assert.deepEqual([...joinFrames([new Float32Array([1]), new Float32Array([2, 3])])], [1, 2, 3]);
    assert.throws(() => downsample(new Float32Array(4), 8000), /up to/);
    const wav = speechWav([new Float32Array(4800)], 48000);
    assert.equal(wav.length, 44 + 1600 * 2);
    assert.equal(Math.round(rms(new Float32Array([0.5, -0.5])) * 100) / 100, 0.5);
  });

  it("hears someone start after a moment of talking and stop after a pause, not a hum", () => {
    const v = new Vad({ frameMs: 40 });
    const run = (level: number, frames: number) => Array.from({ length: frames }, () => v.push(level)).filter(Boolean);
    assert.deepEqual(run(0.005, 50), []);
    assert.deepEqual(run(0.1, 2), []);
    assert.deepEqual(run(0.1, 1), ["start"]);
    assert.ok(v.speaking);
    assert.deepEqual(run(0.1, 20), []);
    assert.deepEqual(run(0.001, 26), []);
    assert.deepEqual(run(0.001, 2), ["end"]);
    assert.equal(v.speaking, false);
    // A cough: loud for a frame, then quiet.
    assert.deepEqual(run(0.2, 1), []);
    assert.deepEqual(run(0.001, 10), []);
    // On and on: cut at the limit.
    const short = new Vad({ frameMs: 100, maxMs: 1000, startMs: 100 });
    const said = Array.from({ length: 10 }, () => short.push(0.2)).filter(Boolean);
    assert.deepEqual(said, ["start", "max"]);
  });
});
