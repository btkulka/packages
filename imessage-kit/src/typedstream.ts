// Message text out of attributedBody.
//
// Current macOS often leaves message.text NULL and keeps the text only in attributedBody: an
// NSAttributedString archived in Apple's typedstream format. The whole format isn't needed to
// read the text: the string is the first NSString in the stream, written as a '+' marker, a
// length, then that many bytes of UTF-8.

const NS_STRING = [0x4e, 0x53, 0x53, 0x74, 0x72, 0x69, 0x6e, 0x67]; // "NSString"
const PLUS = 0x2b;

function indexOf(bytes: Uint8Array, needle: readonly number[], from = 0): number {
  outer: for (let i = from; i <= bytes.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/**
 * The text of an attributedBody blob, or `null` when there is none to read (not a typedstream,
 * no string in it, or an empty one).
 *
 * After "NSString" and the next `+`: a byte under 0x80 is the length itself, 0x81 means a
 * uint16 (little-endian) follows, 0x82 a uint32. A length that runs past the end (a stream
 * cut short) gives what is there. Attachments sit in the text as U+FFFC, one each, as in
 * message.text.
 */
export function decodeAttributedBody(body: Uint8Array | null | undefined): string | null {
  if (!body || body.length === 0) return null;
  const name = indexOf(body, NS_STRING);
  if (name < 0) return null;
  let at = body.indexOf(PLUS, name + NS_STRING.length);
  if (at < 0 || at + 1 >= body.length) return null;
  at++;
  let length = body[at++];
  if (length === 0x81) {
    if (at + 2 > body.length) return null;
    length = body[at] | (body[at + 1] << 8);
    at += 2;
  } else if (length === 0x82) {
    if (at + 4 > body.length) return null;
    length = (body[at] | (body[at + 1] << 8) | (body[at + 2] << 16) | (body[at + 3] << 24)) >>> 0;
    at += 4;
  } else if (length > 0x82) {
    return null;
  }
  if (length === 0) return null;
  const text = new TextDecoder("utf-8").decode(body.subarray(at, Math.min(at + length, body.length)));
  return text || null;
}
