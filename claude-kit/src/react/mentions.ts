import type { Mention } from "./context.js";

// @ in the box: the @ being typed, what it offers for what follows it, and
// the words a sent message's tags stand out by (chat.tsx's MentionMenu and
// Tagged).

/** Lower case without accents, so "benhaus" finds Benhäus. */
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** The @ being typed just before the caret, at the start or after a space (not an email's): where it starts and what follows it, which may run to a few words ("@Gourmet G"). */
export function mentionAt(text: string, caret: number): { start: number; query: string } | undefined {
  const m = /(?:^|[\s(])@((?:[^@\s][^@\n]{0,39})?)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[1].length - 1, query: m[1] } : undefined;
}

/** What a pick puts after the @. */
export const tagOf = (m: Mention) => m.tag ?? m.name;

/** How what's typed fits a word: it starts it (0), starts a word in it (1), is in it (2), or not at all (-1). */
const fit = (word: string, q: string) => (word.startsWith(q) ? 0 : word.split(/[\s\-_.]+/).some((w) => w.startsWith(q)) ? 1 : word.includes(q) ? 2 : -1);

/** Its rank for what's typed, lowest first (-1: not offered), and the length of what it was found by (its name, or the word). */
function rank(m: Mention, q: string): { r: number; len: number } {
  if (m.words) {
    // Each word before the next: a task found by its code comes ahead of every task found only by its title.
    for (const [i, w] of m.words.entries()) {
      const f = fit(fold(w), q);
      if (f >= 0) return { r: i * 3 + f, len: w.length };
    }
    return { r: -1, len: 0 };
  }
  const name = fold(m.name);
  const id = fold(m.id);
  const r = name.startsWith(q) ? 0 : id.startsWith(q) ? 1 : name.split(/[\s\-_.]+/).some((w) => w.startsWith(q)) ? 2 : name.includes(q) || id.includes(q) ? 3 : -1;
  return { r, len: m.name.length };
}

/**
 * What @ offers for what's typed after it: a name it starts, then an id it starts, then a name with a word it
 * starts, then one it's in; one with words of its own by those, each word ahead of the next. Shorter first
 * (name, or the word it was found by), then by name. Nothing typed: all but the `typed` ones, by name. A whole
 * name (or tag) and a space after it is a tag already made, and offers nothing.
 */
export function matchMentions(all: Mention[], typed: string): Mention[] {
  const q = fold(typed);
  if (!q) return all.filter((m) => !m.typed).sort((a, b) => a.name.localeCompare(b.name));
  if (/\s$/.test(q) && all.some((m) => [m.name, m.id, m.tag].some((w) => w !== undefined && fold(w) === q.trim()))) return [];
  return all
    .map((m) => ({ m, ...rank(m, q) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.len - b.len || a.m.name.localeCompare(b.m.name))
    .map((x) => x.m);
}

/** The words a sent message's @tags stand out by: each mention's words (or name and id) and its tag. */
export const tagWords = (all: Mention[]) => [...new Set(all.flatMap((m) => [...(m.words ?? [m.name, m.id]), ...(m.tag ? [m.tag] : [])]))];
