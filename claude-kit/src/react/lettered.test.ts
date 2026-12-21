import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatState } from "../types.js";
import { lettered, optionsSaid, spokenPick } from "./lettered.js";

const chat = (o: Partial<ChatState>): ChatState => ({ id: "c", title: "", status: "working", folder: "", pickedModel: "", mode: "default", items: [], asks: [], ...o }) as ChatState;
const choice = chat({
  blocks: [{ id: "b1", kind: "choice", title: "Which layout?", state: "waiting", props: { options: [{ label: "Inline, like ChatGPT (Recommended)" }, { label: "Full-panel orb" }, { label: "Other", other: true }] } }],
} as Partial<ChatState>);

describe("lettered", () => {
  it("letters a choice of one, leaving Other out, and an ask as yes or no", () => {
    const l = lettered(choice)!;
    assert.deepEqual(
      l.options.map((o) => [o.letter, o.label]),
      [
        ["A", "Inline, like ChatGPT (Recommended)"],
        ["B", "Full-panel orb"],
      ],
    );
    assert.equal(optionsSaid(l), "A, Inline, like ChatGPT, Recommended. B, Full-panel orb.");
    const ask = lettered(chat({ asks: [{ id: "a1", tool: "Bash", title: "Claude wants to run npm test", canAlways: false }] }))!;
    assert.equal(ask.kind, "ask");
    assert.deepEqual(ask.options.map((o) => o.value), ["allow", "deny"]);
  });

  it("leaves a block it can't answer, or a choice of several, to the chat", () => {
    assert.equal(lettered(choice, false), undefined);
    const multi = chat({ blocks: [{ id: "b", kind: "choice", state: "waiting", props: { multi: true, options: [{ label: "x" }] } }] } as Partial<ChatState>);
    assert.equal(lettered(multi), undefined);
  });
});

describe("spokenPick", () => {
  const l = lettered(choice)!;
  const pick = (t: string) => spokenPick(t, l)?.letter;
  it("hears a letter, however whisper writes it", () => {
    assert.equal(pick("A."), "A");
    assert.equal(pick("Option B"), "B");
    assert.equal(pick("Let's go with B, please."), "B");
    assert.equal(pick("Bee."), "B");
    assert.equal(pick("Hey."), "A");
  });
  it("hears a place, or a label's words", () => {
    assert.equal(pick("The second one."), "B");
    assert.equal(pick("the last one"), "B");
    assert.equal(pick("I think the full-panel orb"), "B");
    assert.equal(pick("Inline"), "A");
  });
  it("leaves anything else to be sent as words", () => {
    assert.equal(pick("Actually neither, can you show me a third idea?"), undefined);
    assert.equal(pick("Yes"), undefined);
  });
  it("takes yes or no where that answers it", () => {
    const ask = lettered(chat({ asks: [{ id: "a1", tool: "Bash", title: "Run it", canAlways: false }] }))!;
    assert.equal(spokenPick("Yeah, go ahead.", ask)?.value, "allow");
    assert.equal(spokenPick("Nope.", ask)?.value, "deny");
    assert.equal(spokenPick("B", ask)?.value, "deny");
  });
});
