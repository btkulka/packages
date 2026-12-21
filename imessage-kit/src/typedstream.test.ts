import assert from "node:assert/strict";
import { test } from "node:test";
import { sample } from "./testing/fixture.js";
import { decodeAttributedBody } from "./typedstream.js";

// The samples and what each says are upstream's (imessage-database/src/util/streamtyped.rs's tests, tag 5.0.1).
test("plain text", () => {
  assert.equal(decodeAttributedBody(sample("AttributedBodyTextOnly")), "Noter test");
  assert.equal(decodeAttributedBody(sample("AttributedBodyTextOnly2")), "Test 3");
  assert.equal(decodeAttributedBody(sample("URL")), "https://github.com/ReagentX/Logria");
  assert.equal(decodeAttributedBody(sample("Array")), "A single ChatGPT instance takes 5MW of power to run");
});

test("text outside the basic plane", () => {
  assert.equal(decodeAttributedBody(sample("WeirdText")), "𝖍𝖊𝖑𝖑𝖔 𝖜𝖔𝖗𝖑𝖉");
});

test("attachments stay in the text as U+FFFC", () => {
  assert.equal(decodeAttributedBody(sample("MultiPart")), "￼test 1￼test 2 ￼test 3");
  assert.equal(decodeAttributedBody(sample("Attachment")), "￼This is how the notes look to me fyi, in case it helps make sense of anything");
  assert.equal(decodeAttributedBody(sample("MultiPartWithDeleted")), "From arbitrary byte stream:\r￼To native Rust data structures:\r");
});

test("a text past 127 bytes has its length in two bytes", () => {
  const text = decodeAttributedBody(sample("LongMessage")) ?? "";
  assert.equal(text.slice(0, 15), "Sed nibh velit,");
  assert.equal(Buffer.byteLength(text), 2359);
});

test("a length in four bytes", () => {
  const text = "x".repeat(70_000);
  const body = Buffer.concat([Buffer.from("\x04\x0bstreamtyped NSString\x01\x94\x84\x01+", "latin1"), Buffer.from([0x82, 0x70, 0x11, 0x01, 0x00]), Buffer.from(text), Buffer.from([0x86, 0x84])]);
  assert.equal(decodeAttributedBody(body), text);
});

test("a stream cut short gives what is there", () => {
  // Upstream's sample had a block removed, so its length runs past the text.
  assert.equal(decodeAttributedBody(sample("ExtraData"))?.slice(0, 15), "This is parsing");
  const whole = sample("AttributedBodyTextOnly");
  const cut = Buffer.from(whole).indexOf("Noter test") + "Noter ".length;
  assert.equal(decodeAttributedBody(whole.subarray(0, cut)), "Noter ");
});

test("nothing to read is null", () => {
  assert.equal(decodeAttributedBody(sample("Blank")), null);
  assert.equal(decodeAttributedBody(null), null);
  assert.equal(decodeAttributedBody(undefined), null);
  assert.equal(decodeAttributedBody(new Uint8Array()), null);
  assert.equal(decodeAttributedBody(Buffer.from("not a typedstream at all")), null);
  assert.equal(decodeAttributedBody(Buffer.from("NSString with no marker")), null);
});
