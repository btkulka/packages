// Folders to projects: the longest matching prefix wins, so a rule for a/b beats one for a.

/**
 * A folder as the part after a root folder named `root` ("source" by default), lower case with forward slashes, so
 * D:\source\music\toejam and ~/source/toejam are both "toejam". The root itself is "", and a folder outside it has none.
 */
export function folderKey(path?: string, root = "source"): string | undefined {
  if (!path) return undefined;
  const p = path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const r = root.toLowerCase();
  const i = p.lastIndexOf(`/${r}/`);
  if (i >= 0) return p.slice(i + r.length + 2);
  if (p.endsWith(`/${r}`)) return "";
  return undefined;
}

/** A whole path as a key: lower case, forward slashes, no trailing slash (C:\Users\sam\work → c:/users/sam/work). */
export const pathKey = (path?: string) => (path ? path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() : undefined);

export interface Matcher<P extends string = string> {
  prefix: string;
  project: P;
  how: "rule" | "tool" | "default";
  /** The tool's id, for a tool's folder. */
  tool?: string;
}

const RANK = { rule: 3, tool: 2, default: 1 };
/** The longest folder that holds this one; at the same length a person's rule beats a tool's folder beats a default. */
export function matchFolder<P extends string>(key: string | undefined, matchers: Matcher<P>[]): Matcher<P> | undefined {
  if (key === undefined || key === "") return undefined;
  let best: Matcher<P> | undefined;
  for (const m of matchers) {
    if (!m.prefix || !(key === m.prefix || key.startsWith(`${m.prefix}/`))) continue;
    if (!best || m.prefix.length > best.prefix.length || (m.prefix.length === best.prefix.length && RANK[m.how] > RANK[best.how])) best = m;
  }
  return best;
}

/**
 * What a session's tool calls point at (folders it read and wrote, apps it loaded the context of) as one project,
 * when one has at least 60% of at least three: the suggestion offered for an unassigned session.
 */
export function suggestFrom<P extends string>(hints: Record<string, number>, matchers: Matcher<P>[], toolProject: (id: string) => P | undefined): P | undefined {
  const w: Partial<Record<P, number>> = {};
  let total = 0;
  for (const [h, n] of Object.entries(hints)) {
    const p = h.startsWith("tool:") ? toolProject(h.slice(5)) : matchFolder(h, matchers)?.project;
    if (!p) continue;
    w[p] = (w[p] ?? 0) + n;
    total += n;
  }
  const top = (Object.entries(w) as [P, number][]).sort((a, b) => b[1] - a[1])[0];
  return top && total >= 3 && top[1] / total >= 0.6 ? top[0] : undefined;
}
