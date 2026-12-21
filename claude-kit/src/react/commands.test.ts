import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { voiceCommand } from "./commands.js";

describe("voiceCommand", () => {
  it("hears the commands as whisper writes them", () => {
    assert.equal(voiceCommand("Hold on."), "hold");
    assert.equal(voiceCommand("Wait, wait."), undefined);
    assert.equal(voiceCommand("Okay, go on."), "go");
    assert.equal(voiceCommand("Sorry, can you say that again?"), "again");
    assert.equal(voiceCommand("TL;DR"), "shorter");
    assert.equal(voiceCommand("Tell me more, please."), "longer");
    assert.equal(voiceCommand("Claude, talk faster."), "faster");
    assert.equal(voiceCommand("Slow down a bit"), undefined);
    assert.equal(voiceCommand("Slow down."), "slower");
  });
  it("leaves anything longer to be sent", () => {
    assert.equal(voiceCommand("Wait, did the build pass?"), undefined);
    assert.equal(voiceCommand("Go on and push it to main"), undefined);
  });
});
