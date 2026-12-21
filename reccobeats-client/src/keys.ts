// Musical keys as Spotify and ReccoBeats give them (a pitch class 0–11 and a mode, 1 major and
// 0 minor), named the way people say them and placed on the Camelot wheel DJs mix by.

/** Pitch class 0–11 (0 is C), as written for a major key. */
export const MAJOR_NAMES: readonly string[] = ["C", "D♭", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
/** Pitch class 0–11, as written for a minor key (C♯ minor rather than D♭ minor). */
export const MINOR_NAMES: readonly string[] = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "G♯", "A", "B♭", "B"];

export type KeyMode = 0 | 1;

export interface MusicalKey {
  /** Pitch class, 0 (C) to 11 (B). */
  key: number;
  /** 1 major, 0 minor. */
  mode: KeyMode;
}

function valid(key: unknown, mode: unknown): key is number {
  return typeof key === "number" && Number.isInteger(key) && key >= 0 && key <= 11 && (mode === 0 || mode === 1);
}

/** "F♯ minor", "D♭ major"; null for an unknown key (ReccoBeats and Spotify send -1). */
export function keyName(key: number | null | undefined, mode: number | null | undefined): string | null {
  if (!valid(key, mode)) return null;
  return mode === 1 ? `${MAJOR_NAMES[key]} major` : `${MINOR_NAMES[key]} minor`;
}

/** "F♯m", "D♭": the short form. */
export function keyShortName(key: number | null | undefined, mode: number | null | undefined): string | null {
  if (!valid(key, mode)) return null;
  return mode === 1 ? MAJOR_NAMES[key]! : `${MINOR_NAMES[key]}m`;
}

/** The wheel's number (1–12) for a major key; a minor key shares its relative major's (three semitones up). */
function wheelNumber(key: number, mode: KeyMode): number {
  const major = mode === 1 ? key : (key + 3) % 12;
  return (((major * 7) % 12) + 7) % 12 + 1;
}

/** The Camelot code: "8B" for C major, "8A" for A minor. Null for an unknown key. */
export function camelot(key: number | null | undefined, mode: number | null | undefined): string | null {
  if (!valid(key, mode)) return null;
  return `${wheelNumber(key, mode as KeyMode)}${mode === 1 ? "B" : "A"}`;
}

/** "8a", " 12B " → { key, mode }; null for anything that isn't a Camelot code. */
export function parseCamelot(code: string | null | undefined): MusicalKey | null {
  const m = String(code ?? "").trim().toUpperCase().match(/^(1[0-2]|[1-9])([AB])$/);
  if (!m) return null;
  const n = Number(m[1]);
  const mode: KeyMode = m[2] === "B" ? 1 : 0;
  for (let key = 0; key < 12; key++) if (wheelNumber(key, mode) === n) return { key, mode };
  return null;
}

/** Normalizes a code ("08a" is not one; "8a" → "8A"). Null when it isn't a Camelot code. */
export function normalizeCamelot(code: string | null | undefined): string | null {
  const k = parseCamelot(code);
  return k ? camelot(k.key, k.mode) : null;
}

/**
 * The keys that mix with one, by the wheel's usual rule: itself, one step either way on the same
 * ring, and the same number on the other ring (its relative major or minor). Four codes, itself first.
 */
export function camelotNeighbors(code: string): string[] {
  const k = parseCamelot(code);
  if (!k) return [];
  const n = wheelNumber(k.key, k.mode);
  const ring = k.mode === 1 ? "B" : "A";
  const other = k.mode === 1 ? "A" : "B";
  const step = (d: number) => ((n - 1 + d + 12) % 12) + 1;
  return [`${n}${ring}`, `${step(-1)}${ring}`, `${step(1)}${ring}`, `${n}${other}`];
}

/** Every Camelot code in wheel order: 1A, 1B, 2A … 12B. */
export const CAMELOT_CODES: readonly string[] = Array.from({ length: 24 }, (_, i) => `${Math.floor(i / 2) + 1}${i % 2 ? "B" : "A"}`);
