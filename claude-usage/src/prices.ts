// What Claude's tokens would cost at Anthropic's API list prices. A subscription doesn't bill by the token, so these
// are the weights a plan's flat fee is shared out by, and the real price of API key spend.

/** Tokens: uncached input, output, cache reads, cache writes for 5 minutes and for an hour. */
export interface Tok {
  in: number;
  out: number;
  cr: number;
  cw5: number;
  cw1: number;
}
export const zeroTok = (): Tok => ({ in: 0, out: 0, cr: 0, cw5: 0, cw1: 0 });
export function addTok(a: Tok, b: Partial<Tok>): Tok {
  a.in += b.in ?? 0;
  a.out += b.out ?? 0;
  a.cr += b.cr ?? 0;
  a.cw5 += b.cw5 ?? 0;
  a.cw1 += b.cw1 ?? 0;
  return a;
}
export const tokTotal = (t: Tok) => t.in + t.out + t.cr + t.cw5 + t.cw1;

/** $ per million tokens: input, output, cache read. Cache writes are 1.25× input (5 minutes) and 2× input (an hour). */
export interface Price {
  in: number;
  out: number;
  cr: number;
}

/** Anthropic's first-party list prices (the claude-api skill's table, cached 2026-10-06; checked 2026-12-07). */
export const PRICES: Record<string, Price> = {
  "claude-fable-5-1": { in: 10, out: 50, cr: 0.25 },
  "claude-mythos-5-1": { in: 10, out: 50, cr: 0.25 },
  "claude-fable-5": { in: 10, out: 50, cr: 1 },
  "claude-mythos-5": { in: 10, out: 50, cr: 1 },
  "claude-opus-5-5": { in: 4, out: 20, cr: 0.2 },
  "claude-opus-5": { in: 5, out: 25, cr: 0.5 },
  "claude-opus-4-8": { in: 5, out: 25, cr: 0.5 },
  "claude-opus-4-7": { in: 5, out: 25, cr: 0.5 },
  "claude-opus-4-6": { in: 5, out: 25, cr: 0.5 },
  "claude-opus-4-5": { in: 5, out: 25, cr: 0.5 },
  "claude-sonnet-5-5": { in: 2, out: 10, cr: 0.2 },
  "claude-sonnet-5": { in: 2, out: 10, cr: 0.2 },
  "claude-sonnet-4-6": { in: 3, out: 15, cr: 0.3 },
  "claude-sonnet-4-5": { in: 3, out: 15, cr: 0.3 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, cr: 0.01 },
  "claude-haiku-4-5": { in: 1, out: 5, cr: 0.1 },
};
/** A model the table doesn't know is priced as its family's newest (claude-fable-5-2 as Fable 5.1), and said to be assumed. */
const FAMILY: [RegExp, string][] = [
  [/fable|mythos/, "claude-fable-5-1"],
  [/opus/, "claude-opus-5-5"],
  [/sonnet/, "claude-sonnet-5-5"],
  [/haiku/, "claude-haiku-5-5"],
];
const FREE: Price = { in: 0, out: 0, cr: 0 };

/** The model's price, without a date suffix ("claude-opus-4-5-20251101"), and whether it's a guess. */
export function priceOf(model: string): { price: Price; assumed: boolean; as?: string } {
  const m = model.toLowerCase().replace(/-\d{8}$/, "").replace(/^(anthropic\.|us\.anthropic\.)/, "");
  if (PRICES[m]) return { price: PRICES[m], assumed: false };
  if (m === "<synthetic>" || !m) return { price: FREE, assumed: false };
  const fam = FAMILY.find(([re]) => re.test(m));
  return fam ? { price: PRICES[fam[1]], assumed: true, as: fam[1] } : { price: PRICES["claude-opus-5-5"], assumed: true, as: "claude-opus-5-5" };
}

/** What the tokens would cost at API list price, in dollars. */
export function costOf(model: string, t: Tok): number {
  const p = priceOf(model).price;
  return (t.in * p.in + t.out * p.out + t.cr * p.cr + t.cw5 * p.in * 1.25 + t.cw1 * p.in * 2) / 1e6;
}

/** A message's `usage` as Claude Code writes it into a transcript. */
export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number };
  speed?: string;
}

/** A usage block as tokens. Fast mode bills twice the price, so it counts as twice the tokens and every price applies. */
export function tokOfUsage(u: Usage): Tok {
  const x = u.speed === "fast" ? 2 : 1;
  const cw5 = u.cache_creation?.ephemeral_5m_input_tokens;
  const cw1 = u.cache_creation?.ephemeral_1h_input_tokens;
  const cw = u.cache_creation_input_tokens ?? 0;
  return {
    in: (u.input_tokens ?? 0) * x,
    out: (u.output_tokens ?? 0) * x,
    cr: (u.cache_read_input_tokens ?? 0) * x,
    // Older transcripts give only the total written: priced as 5-minute writes.
    cw5: (cw5 ?? (cw1 === undefined ? cw : 0)) * x,
    cw1: (cw1 ?? 0) * x,
  };
}
