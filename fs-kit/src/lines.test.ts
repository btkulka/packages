import assert from "node:assert/strict";
import { test } from "node:test";
import { lineSplitter, MAX_LINE } from "./index.js";

/** Every line a run of chunks makes, the stream's end included. */
const linesOf = (...chunks: string[]) => {
  const s = lineSplitter();
  return [...chunks.flatMap((c) => s.push(c)), ...s.end()];
};

test("a line that spans two reads stays one line", () => {
  const s = lineSplitter();
  assert.deepEqual(s.push("VITE v5 ready in "), []);
  assert.deepEqual(s.push("312 ms\n  ➜  Local: http://localhost:5173/\n"), ["VITE v5 ready in 312 ms", "  ➜  Local: http://localhost:5173/"]);
});

test("the unfinished last line comes out when the stream ends", () => {
  const s = lineSplitter();
  assert.deepEqual(s.push("first\nsecond, no newline"), ["first"]);
  assert.deepEqual(s.end(), ["second, no newline"]);
  assert.deepEqual(s.end(), []);
});

test("\\r\\n is a line end, even split across reads; \\r\\r\\n too", () => {
  assert.deepEqual(linesOf("one\r\ntwo\r", "\nthree\r\n"), ["one", "two", "three"]);
  assert.deepEqual(linesOf("CommandLine=node x\r\r\n\r\r\n"), ["CommandLine=node x"]);
});

test("only what follows the last \\r is kept, the way a progress bar redraws, across reads too", () => {
  assert.deepEqual(linesOf("Downloading 10%\rDownloading 50%\rDownloading 100%\ndone\n"), ["Downloading 100%", "done"]);
  const s = lineSplitter();
  for (let i = 0; i <= 100; i++) assert.deepEqual(s.push(`\rbuilding ${i}%`), []);
  assert.deepEqual(s.push("\n"), ["building 100%"]);
  assert.deepEqual(linesOf("50%\r", "60%\n"), ["60%"]);
});

test("blank lines are left out (spaces aren't blank)", () => {
  assert.deepEqual(linesOf("a\n\n\r\n   \nb\n"), ["a", "   ", "b"]);
});

test("a long line is cut to MAX_LINE and says how much more there was, over many reads too", () => {
  assert.deepEqual(linesOf(`${"x".repeat(MAX_LINE + 10)}\n`), [`${"x".repeat(MAX_LINE)}… (10 more chars)`]);
  const s = lineSplitter();
  const chunk = "y".repeat(3000);
  s.push(chunk);
  s.push(chunk);
  s.push(chunk);
  assert.deepEqual(s.push("\nnext\n"), [`${"y".repeat(MAX_LINE)}… (${9000 - MAX_LINE} more chars)`, "next"]);
  const t = lineSplitter();
  t.push("z".repeat(MAX_LINE * 2));
  assert.deepEqual(t.push("\rshort\n"), ["short"]);
  const u = lineSplitter();
  u.push("q".repeat(MAX_LINE + 5));
  assert.deepEqual(u.end(), [`${"q".repeat(MAX_LINE)}… (5 more chars)`]);
});

test("maxLine sets the cut", () => {
  const s = lineSplitter({ maxLine: 5 });
  assert.deepEqual(s.push("abcdefgh\nabc\n"), ["abcde… (3 more chars)", "abc"]);
});

test("two streams keep their unfinished lines apart, one splitter each", () => {
  const out = lineSplitter();
  const err = lineSplitter();
  assert.deepEqual(out.push("hel"), []);
  assert.deepEqual(err.push("warn"), []);
  assert.deepEqual(out.push("lo\n"), ["hello"]);
  assert.deepEqual(err.push("ing\n"), ["warning"]);
});
