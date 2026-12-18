import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bestModel, cleanTranscript, whisperCpp } from "./index.js";

describe("whisperCpp", () => {
  it("takes out what whisper writes for silence and noise", () => {
    assert.equal(cleanTranscript(" [BLANK_AUDIO] "), "");
    assert.equal(cleanTranscript(" Open the dashboard. [MUSIC] (soft music)"), "Open the dashboard.");
    assert.equal(cleanTranscript("Thanks for watching!"), "");
    assert.equal(cleanTranscript("Thank you, that's all."), "Thank you, that's all.");
  });

  it("picks the biggest model family there, leaving out VAD models", () => {
    const dir = mkdtempSync(join(tmpdir(), "ck-models-"));
    try {
      assert.equal(bestModel(join(dir, "none")), undefined);
      for (const [f, n] of [["ggml-base.en.bin", 10], ["ggml-silero-v5.1.2.bin", 1], ["ggml-large-v3-turbo-q5_0.bin", 5], ["ggml-small.en.bin", 8]] as const) writeFileSync(join(dir, f), Buffer.alloc(n));
      assert.equal(bestModel(dir), join(dir, "ggml-large-v3-turbo-q5_0.bin"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("says how to set it up when there's no model, and takes only WAV", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ck-voice-"));
    mkdirSync(join(dir, "models"));
    try {
      const v = whisperCpp({ dir });
      await assert.rejects(v.transcribe({ data: Buffer.alloc(10), type: "audio/webm" }, {}), /takes WAV/);
      await assert.rejects(v.transcribe({ data: Buffer.alloc(10), type: "audio/wav" }, {}), /no whisper model.*voice-setup/s);
      v.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
