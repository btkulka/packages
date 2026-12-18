// Items (a session, a chat, an API key) and the projects they're assigned to, whole or split.

import { periodFor, type Period } from "./periods.js";
import { costOf, tokTotal, type Tok } from "./prices.js";

/** A day's tokens by model: day (YYYY-MM-DD) → model → tokens. */
export type Days = Record<string, Record<string, Tok>>;

/** Its tokens and dollars at API prices in each period it has usage in. */
export type PeriodNumbers = Record<string, { tokens: number; usd: number }>;

/** What the arithmetic needs of an item: its project (or "none"), an optional split, its source and its numbers by period. */
export interface ItemBase<P extends string = string> {
  key: string;
  project: P | "none";
  /** Shared across projects: each one's fraction (adding up to 1). project is then the largest. */
  split?: Partial<Record<P, number>>;
  source: string;
  periods: PeriodNumbers;
}

/** An item's numbers added up by period, with the models it used and its totals. */
export function itemize<R extends { days: Days }>(raw: R, periods: Period[]): Omit<R, "days"> & { models: string[]; tokens: number; usd: number; periods: PeriodNumbers } {
  const { days, ...rest } = raw;
  const per: PeriodNumbers = {};
  const models = new Set<string>();
  let tokens = 0;
  let usd = 0;
  for (const [day, byModel] of Object.entries(days)) {
    const p = periodFor(day, periods);
    for (const [model, t] of Object.entries(byModel)) {
      if (model !== "<synthetic>") models.add(model);
      const n = tokTotal(t);
      const c = costOf(model, t);
      tokens += n;
      usd += c;
      if (!p) continue;
      const slot = (per[p] ??= { tokens: 0, usd: 0 });
      slot.tokens += n;
      slot.usd += c;
    }
  }
  return { ...rest, models: [...models], tokens, usd, periods: per };
}

/** An item's projects and the fraction of it each gets: its split, or all of it to its one project. */
export function partsOf<P extends string>(it: { project: P | "none"; split?: Partial<Record<P, number>> }): [P | "none", number][] {
  return it.split ? (Object.entries(it.split) as [P, number][]).filter(([, f]) => f > 0) : [[it.project, 1]];
}

/**
 * Weights ({ a: 60, b: 40 }, or a list of projects for even parts) as fractions adding up to 1, each key resolved to
 * a project by `resolve` (which throws or returns undefined for an unknown one); none when fewer than two get a part.
 */
export function normalSplit<P extends string>(weights: unknown, resolve: (key: string) => P | undefined): Partial<Record<P, number>> | undefined {
  if (Array.isArray(weights)) weights = Object.fromEntries(weights.map((p) => [p, 1]));
  if (!weights || typeof weights !== "object") return undefined;
  const out: Partial<Record<P, number>> = {};
  let sum = 0;
  for (const [k, v] of Object.entries(weights as Record<string, unknown>)) {
    const p = resolve(k);
    const n = Number(v);
    if (!p) throw new Error(`No project called ${k}.`);
    if (!(n > 0)) continue;
    out[p] = (out[p] ?? 0) + n;
    sum += n;
  }
  const ids = Object.keys(out) as P[];
  if (ids.length < 2) return undefined;
  for (const id of ids) out[id] = out[id]! / sum;
  return out;
}

/** A split as words, largest first: "FM 60% · NHI 40%". */
export const splitLabel = <P extends string>(split: Partial<Record<P, number>>, nameOf: (p: P) => string = (p) => p) =>
  (Object.entries(split) as [P, number][])
    .sort((a, b) => b[1] - a[1])
    .map(([id, f]) => `${nameOf(id)} ${Math.round(f * 100)}%`)
    .join(" · ");
