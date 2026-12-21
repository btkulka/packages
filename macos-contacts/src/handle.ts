// One key per person-reaching address, so an iMessage handle ("+15125550101"), a number as
// Contacts shows it ("(512) 555-0101") and an email in any case all meet at the same contact.

// Digits with the punctuation people put around them; a leading + or (. Anything else (an
// alphanumeric sender like "AMAZON", a business chat urn) is not a phone number.
const PHONE = /^[+(]?\s*\d[\d\s().+/-]*$/;
// Where an extension or a dial pause starts: "512-555-0101 x12", "…;ext=12", "…,,12".
const EXTENSION = /\s*(?:ext\.?|x|#|;|,).*$/i;

/**
 * The matching key for an iMessage handle, a phone number in any format, or an email.
 *
 * - Emails: trimmed and lowercased. `"Jane@Example.com "` → `"jane@example.com"`.
 * - Phones: digits only, the leading 1 dropped from a US 11-digit number, then the last 10
 *   digits. `"+15125550101"`, `"(512) 555-0101"` and `"512.555.0101"` → `"5125550101"`.
 * - Short codes (under 7 digits) stay as they are: `"22000"` → `"22000"`.
 * - Anything else is trimmed and lowercased, so it still matches itself.
 */
export function handleKey(handle: string): string {
  const raw = String(handle ?? "")
    .trim()
    .replace(/^(?:mailto|tel|sms):/i, "");
  if (raw.includes("@")) return raw.toLowerCase();
  const main = raw.replace(EXTENSION, "");
  if (!PHONE.test(main)) return raw.toLowerCase();
  const digits = main.replace(/\D/g, "");
  if (digits.length < 7) return digits;
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  return national.length > 10 ? national.slice(-10) : national;
}
