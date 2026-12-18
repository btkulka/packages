import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { INLINE, isItalic, place, TASK, type List } from "./markdown.js";

/** The spans INLINE cuts out of a text (the odd parts of its split). */
const spans = (text: string) => text.split(INLINE).filter((_, i) => i % 2 === 1);

describe("INLINE", () => {
  it("cuts italics, bold and strikethrough", () => {
    assert.deepEqual(spans("an *odd* and _quiet_ **bold** ~~gone~~ day"), ["*odd*", "_quiet_", "**bold**", "~~gone~~"]);
    assert.ok(isItalic("*odd*") && isItalic("_quiet_") && isItalic("*a*"));
  });

  it("leaves snake_case, arithmetic, globs and paths alone", () => {
    assert.deepEqual(spans("set max_items and __init__ to 2 * 3 * 4"), []);
    assert.deepEqual(spans("match *.ts and *.js"), []);
    assert.deepEqual(spans("see D:\\source\\my_app\\a_b.ts now"), ["D:\\source\\my_app\\a_b.ts"]);
    assert.deepEqual(spans("`some_var_name` stays code"), ["`some_var_name`"]);
  });
});

describe("place", () => {
  it("nests an item two or more further in under the last one", () => {
    const top: List = { ordered: false, indent: 0, items: [] };
    place(top, 0, false).items.push({ text: "a" });
    place(top, 2, false).items.push({ text: "a1" });
    place(top, 4, true).items.push({ text: "a1i" });
    place(top, 2, false).items.push({ text: "a2" });
    place(top, 0, false).items.push({ text: "b" });
    assert.deepEqual(
      top.items.map((i) => i.text),
      ["a", "b"],
    );
    assert.deepEqual(
      top.items[0].sub?.items.map((i) => i.text),
      ["a1", "a2"],
    );
    assert.equal(top.items[0].sub?.items[0].sub?.ordered, true);
    assert.equal(top.items[0].sub?.items[0].sub?.items[0].text, "a1i");
  });

  it("reads task items", () => {
    assert.equal(TASK.exec("[x] done")?.[1], "x");
    assert.equal(TASK.exec("[ ] to do")?.[2], "to do");
    assert.equal(TASK.exec("[link](x)"), null);
  });
});
