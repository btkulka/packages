// Shared bits of the charts: tints of a colour through color-mix (so a `var(--ui-…)` works as well as a hex),
// a round top for an axis, and where a tooltip sits.

/** `color` at `pct`% over transparent. Works with any CSS colour, variables included. */
export const tint = (color: string, pct: number): string => `color-mix(in srgb, ${color} ${Math.round(Math.max(0, Math.min(1, pct)) * 100)}%, transparent)`;

/** The default series colour: the theme's accent. */
export const ACCENT = "var(--ui-accent)";

/** A round number at or above `max` for the top of an axis: 1, 2, 2.5, 5 or 10 times a power of ten. */
export function niceTop(max: number): number {
  if (!(max > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= max - 1e-9) return m * p;
  return 10 * p;
}

/** A tooltip's edge: pinned to the start in the first third, the end in the last, centred between. */
export const tipAlign = (i: number, n: number): "start" | "end" | "" => (i < n / 3 ? "start" : i >= (n * 2) / 3 ? "end" : "");

/** Which labels show: every `every`th, counted from the start or back from the last (so the latest always has one). */
export const labelled = (i: number, n: number, every: number, from: "start" | "end"): boolean => (from === "start" ? i % every === 0 : (n - 1 - i) % every === 0);

/** An even spread of `count` indexes over `n` points, first and last included. */
export function spread(n: number, count: number): number[] {
  const k = Math.min(count, n);
  if (k <= 1) return n ? [n - 1] : [];
  return Array.from({ length: k }, (_, i) => Math.round((i * (n - 1)) / (k - 1)));
}
