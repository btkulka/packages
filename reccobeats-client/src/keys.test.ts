import { test } from "node:test";
import assert from "node:assert/strict";
import { CAMELOT_CODES, camelot, camelotNeighbors, keyName, keyShortName, normalizeCamelot, parseCamelot } from "./index.js";

test("the Camelot wheel: the published codes for each key", () => {
  const major: Record<number, string> = { 0: "8B", 7: "9B", 2: "10B", 9: "11B", 4: "12B", 11: "1B", 6: "2B", 1: "3B", 8: "4B", 3: "5B", 10: "6B", 5: "7B" };
  const minor: Record<number, string> = { 9: "8A", 4: "9A", 11: "10A", 6: "11A", 1: "12A", 8: "1A", 3: "2A", 10: "3A", 5: "4A", 0: "5A", 7: "6A", 2: "7A" };
  for (const [k, code] of Object.entries(major)) assert.equal(camelot(Number(k), 1), code, `major ${k}`);
  for (const [k, code] of Object.entries(minor)) assert.equal(camelot(Number(k), 0), code, `minor ${k}`);
});

test("parseCamelot is the inverse, and forgiving about case and spaces", () => {
  for (let key = 0; key < 12; key++) {
    for (const mode of [0, 1] as const) assert.deepEqual(parseCamelot(camelot(key, mode)), { key, mode });
  }
  assert.deepEqual(parseCamelot(" 8a "), { key: 9, mode: 0 });
  assert.equal(normalizeCamelot("12b"), "12B");
  for (const bad of ["13A", "0B", "8C", "", "A8", "08A", null]) assert.equal(parseCamelot(bad), null, String(bad));
});

test("unknown keys have no name and no code", () => {
  assert.equal(camelot(-1, 1), null);
  assert.equal(camelot(3, null), null);
  assert.equal(keyName(12, 0), null);
  assert.equal(keyShortName(undefined, 1), null);
});

test("key names read the way people write them", () => {
  assert.equal(keyName(6, 0), "F♯ minor");
  assert.equal(keyName(1, 1), "D♭ major");
  assert.equal(keyName(1, 0), "C♯ minor");
  assert.equal(keyShortName(8, 0), "G♯m");
  assert.equal(keyShortName(10, 1), "B♭");
});

test("neighbours: itself, a step either way, and the other ring", () => {
  assert.deepEqual(camelotNeighbors("8A"), ["8A", "7A", "9A", "8B"]);
  assert.deepEqual(camelotNeighbors("1B"), ["1B", "12B", "2B", "1A"]);
  assert.deepEqual(camelotNeighbors("12a"), ["12A", "11A", "1A", "12B"]);
  assert.deepEqual(camelotNeighbors("nope"), []);
});

test("every code once, in wheel order", () => {
  assert.equal(CAMELOT_CODES.length, 24);
  assert.equal(new Set(CAMELOT_CODES).size, 24);
  assert.deepEqual(CAMELOT_CODES.slice(0, 3), ["1A", "1B", "2A"]);
});
