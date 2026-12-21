import assert from "node:assert/strict";
import { test } from "node:test";
import { handleKey } from "./handle.js";

test("a phone number in any format gives one key", () => {
  for (const number of ["+15125550101", "(512) 555-0101", "512.555.0101", "1 512 555 0101", "512-555-0101", "tel:+15125550101"]) {
    assert.equal(handleKey(number), "5125550101", number);
  }
});

test("an email is trimmed and lowercased", () => {
  assert.equal(handleKey("Jane@Example.com "), "jane@example.com");
  assert.equal(handleKey("jane@example.com"), "jane@example.com");
  assert.equal(handleKey("mailto:Jane@Example.com"), "jane@example.com");
});

test("short codes stay as they are", () => {
  assert.equal(handleKey("22000"), "22000");
  assert.equal(handleKey("262-966"), "262966");
});

test("numbers from other countries match on their last 10 digits", () => {
  assert.equal(handleKey("+44 7911 123456"), "7911123456");
  assert.equal(handleKey("07911 123456"), "7911123456");
  // An 11-digit number that doesn't start with 1 is not a US number with its country code.
  assert.equal(handleKey("+61 412 345 678"), "1412345678");
});

test("a local number without an area code keeps its digits", () => {
  assert.equal(handleKey("555-0101"), "5550101");
});

test("an extension is not part of the number", () => {
  assert.equal(handleKey("(512) 555-0101 x204"), "5125550101");
  assert.equal(handleKey("512-555-0101 ext. 9"), "5125550101");
});

test("anything else still matches itself", () => {
  assert.equal(handleKey(" AMAZON "), "amazon");
  assert.equal(handleKey("urn:biz:1234-ABCD"), "urn:biz:1234-abcd");
  assert.equal(handleKey(""), "");
  assert.equal(handleKey(undefined as unknown as string), "");
});
