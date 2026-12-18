// Each period's flat fee shared out by usage, and the ledger of what one party owes another.
//
// Every project belongs to a party (who pays for its share of the plan). A period's fee is split by each assigned
// project's usage at API prices; unassigned usage is left out until it's assigned, and whatever isn't shared out yet
// lands on `restParty` (the one who pays the plan). Usage outside the plan (API keys) isn't part of the split: it's
// counted at its real price for the party its project belongs to.

import type { Period } from "./periods.js";
import { partsOf, type ItemBase } from "./items.js";

export interface ProjectTotal {
  tokens: number;
  /** API-equivalent dollars. */
  usd: number;
  /** Its share of the period's fee, in dollars (none for usage outside the plan or unassigned usage). */
  share: number;
  items: number;
}

export interface PeriodSplit<P extends string = string> extends Period {
  byProject: Record<P | "none", ProjectTotal>;
  bySource: Record<string, { tokens: number; usd: number }>;
  /** API-equivalent dollars of the plan's usage (everything in the plan), assigned and not. */
  subUsd: number;
  /** Of which unassigned. */
  unassignedUsd: number;
  /** Party (or "none" for unassigned) → real dollars spent outside the plan. */
  outside: Record<string, number>;
  /** Party → its share of the fee. Adds up to the fee; the unshared rest is on restParty. */
  shares: Record<string, number>;
  fee: number;
  /** A party's share of this period was set by hand (its transcripts are gone, say): the projects' shares are scaled to it. */
  fixed?: boolean;
}

export interface SplitOptions<P extends string> {
  projects: readonly P[];
  /** The plan's price for a billed period. */
  fee: number;
  /** Who pays for a project's share. */
  partyOf: (p: P) => string;
  /** Who pays what isn't shared out yet (nothing assigned in a period): the party who pays the plan. */
  restParty: string;
  /** Whether an item's usage is part of the plan (default: every item). API key spend is outside it. */
  inPlan?: (item: ItemBase<P>) => boolean;
  /** Sources to list even with nothing in them (so bySource always has them). */
  sources?: readonly string[];
  /** Period key → one party's share set by hand. */
  fixed?: Record<string, { party: string; amount: number }>;
}

const blank = (): ProjectTotal => ({ tokens: 0, usd: 0, share: 0, items: 0 });

/** Each period's projects, sources, fee split by party, and spend outside the plan. */
export function splitPeriods<P extends string>(items: ItemBase<P>[], periods: Period[], o: SplitOptions<P>): PeriodSplit<P>[] {
  const inPlan = o.inPlan ?? (() => true);
  return periods.map((p) => {
    const byProject = Object.fromEntries([...o.projects, "none"].map((b) => [b, blank()])) as Record<P | "none", ProjectTotal>;
    const bySource: Record<string, { tokens: number; usd: number }> = Object.fromEntries((o.sources ?? []).map((s) => [s, { tokens: 0, usd: 0 }]));
    const outside: Record<string, number> = {};
    for (const it of items) {
      const n = it.periods[p.key];
      if (!n) continue;
      const src = (bySource[it.source] ??= { tokens: 0, usd: 0 });
      src.tokens += n.tokens;
      src.usd += n.usd;
      const plan = inPlan(it);
      for (const [b, f] of partsOf(it)) {
        if (!plan) {
          const who = b === "none" ? "none" : o.partyOf(b as P);
          outside[who] = (outside[who] ?? 0) + n.usd * f;
          continue;
        }
        const t = (byProject[b] ??= blank());
        t.tokens += n.tokens * f;
        t.usd += n.usd * f;
        t.items++;
      }
    }
    const subUsd = Object.values<ProjectTotal>(byProject).reduce((s, t) => s + t.usd, 0);
    const assigned = subUsd - byProject.none.usd;
    const fee = p.billed ? o.fee : 0;
    const shares: Record<string, number> = {};
    for (const id of o.projects) {
      const share = assigned > 0 ? (fee * byProject[id].usd) / assigned : 0;
      byProject[id].share = share;
      const who = o.partyOf(id);
      shares[who] = (shares[who] ?? 0) + share;
    }
    // A party's own figure for the period wins: its projects scaled to it, everyone else's to the rest.
    const set = p.billed ? o.fixed?.[p.key] : undefined;
    if (set) {
      const want = Math.min(fee, Math.max(0, set.amount));
      const was = shares[set.party] ?? 0;
      const othersWas = fee - was;
      for (const id of o.projects) {
        const t = byProject[id];
        t.share = o.partyOf(id) === set.party ? (was > 0 ? (t.share * want) / was : 0) : othersWas > 0 ? (t.share * (fee - want)) / othersWas : 0;
      }
      for (const k of Object.keys(shares)) shares[k] = 0;
      for (const id of o.projects) shares[o.partyOf(id)] = (shares[o.partyOf(id)] ?? 0) + byProject[id].share;
      shares[set.party] = want;
    }
    // Whatever isn't shared out (nothing assigned yet, or a fixed share with no one else's usage) is the plan payer's.
    const sharedOut = Object.values(shares).reduce((s, v) => s + v, 0);
    if (fee - sharedOut > 0.000001) shares[o.restParty] = (shares[o.restParty] ?? 0) + (fee - sharedOut);
    return { ...p, byProject, bySource, subUsd, unassignedUsd: byProject.none.usd, outside, shares, fee, ...(set && { fixed: true }) };
  });
}

export interface Payment {
  id: string;
  date: string;
  amount: number;
  note?: string;
}

export interface LedgerRow {
  date: string;
  kind: "charge" | "payment";
  label: string;
  /** Positive: owed; negative: paid. */
  amount: number;
  balance: number;
  payment?: string;
  period?: string;
  /** The charge is for the period still running, so it moves until that period ends. */
  running?: boolean;
}

/**
 * What `party` owes the plan's payer, as a ledger: each billed period's share and the party's spend outside the plan,
 * its payments, and the running balance. `label` words each period's charge.
 */
export function ledgerFor(summaries: PeriodSplit[], party: string, payments: Payment[], label: (s: PeriodSplit) => string): { rows: LedgerRow[]; balance: number } {
  const lines: Omit<LedgerRow, "balance">[] = [];
  for (const s of summaries) {
    if (!s.billed) continue;
    lines.push({ date: s.start, kind: "charge", label: label(s), amount: (s.shares[party] ?? 0) + (s.outside[party] ?? 0), period: s.key, ...(s.current && { running: true }) });
  }
  for (const p of payments) lines.push({ date: p.date, kind: "payment", label: p.note ? `Paid · ${p.note}` : "Paid", amount: -p.amount, payment: p.id });
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === "charge" ? -1 : 1));
  let balance = 0;
  const rows = lines.map((l) => ({ ...l, balance: (balance = Math.round((balance + l.amount) * 100) / 100) }));
  return { rows, balance };
}
