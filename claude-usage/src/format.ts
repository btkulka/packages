/** A dollar amount: "$1,234" past $100, "$12.34" under. */
export function usd(n: number, cents?: boolean): string {
  const v = Math.abs(n) < 0.005 ? 0 : n;
  return v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents || Math.abs(v) < 100 ? 2 : 0, minimumFractionDigits: cents || Math.abs(v) < 100 ? 2 : 0 });
}

/** Tokens, short: 940, 12.4K, 3.1M, 9.7B. */
export function tokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  const [d, u] = n >= 1e9 ? [1e9, "B"] : n >= 1e6 ? [1e6, "M"] : [1e3, "K"];
  const v = n / d;
  return `${v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, "")}${u}`;
}
