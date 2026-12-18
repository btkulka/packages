// The plain-text parts of prose.tsx's markdown, kept apart so they're tested without React.

/**
 * The spans inline() cuts a text at: images, code, bold, ~~strikethrough~~, *italics* and _italics_ (not inside a
 * word, so snake_case and 2*3*4 stay as they are), links, addresses and bare paths.
 */
export const INLINE =
  /(!\[[^\]\n]*\]\([^)\n]+\)|`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|(?<![\w*])\*(?![\s*])[^*\n]*?[^\s*]\*(?![\w*])|(?<![\w*])\*[^\s*]\*(?![\w*])|(?<![\w\\/])_(?![\s_])[^_\n]*?[^\s_]_(?!\w)|(?<![\w\\/])_[^\s_]_(?!\w)|\[[^\]\n]+\]\([^)\s]+\)|https?:\/\/[^\s)>\]]+|(?<![\w\\/])[A-Za-z]:[\\/][^\s`*?"<>|()[\]]+)/g;

/** An italic span INLINE cut out: *x* or _x_. */
export const isItalic = (t: string) => t.length > 2 && /^([*_])[^\s*_]/.test(t) && t.endsWith(t[0]) && !t.includes("\n");

/** A list item and the list under it. */
export type Item = { text: string; sub?: List };
export type List = { ordered: boolean; indent: number; items: Item[] };

/** A task list item's text: "[ ] x" or "[x] x". */
export const TASK = /^\[([ xX])\]\s+([\s\S]*)$/;

/** The list an item `indent` in belongs to: a sub-list of the last item when it's two or more further in than its list. */
export function place(top: List, indent: number, ordered: boolean): List {
  let at: List = top;
  for (;;) {
    const last = at.items[at.items.length - 1];
    if (!last || indent < at.indent + 2) return at;
    last.sub ??= { ordered, indent, items: [] };
    at = last.sub;
  }
}
